'use strict';
/*
 * Esagono Settings: the iDrive 8 app (Apps menu tile) that sets up the Esagono cluster
 * widget. One native list screen (rhmiData/uiDescriptions/ID8): a status line, then a
 * row per setting showing its value on the right; pressing a row cycles it. Changes go
 * to the esagono-cluster service over its control socket and show on the cluster at once.
 *
 * Built on the head unit by MGU Store against the car's own oap-sdk (mgu-app.json).
 */
const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logging = require('oap-sdk/src/logging/logging');
const { CtlClient } = require('./ctl_client.js');
const model = require('./settings_model.js');
const { Dashboard } = require('./dashboard.js');

const logger = logging.getSDKLogger();

const STATE = 'ST_OnlineApps_Esagono';
const STATUS = 'esgStatus';
const ROW_KEY = 2;                  // a press's row in a raw userEvent's parameterMap
const ENTRY_UUID = 'e2d7a9c4-1f63-4b8e-a5d0-3c9b6e71f284';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bounded = (fn, ms, label) => {
    let timer;
    return Promise.race([Promise.resolve().then(fn), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + ' timed out')), ms);
    })]).then((v) => { clearTimeout(timer); return v; }, (e) => { clearTimeout(timer); throw e; });
};
const FOREGROUND_REASONS = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];

class EsagonoSettings extends OnlineApp {
    constructor() {
        super();
        this._state = null;
        this._comps = {};
        this._byId = {};
        this._written = {};
        this._lastPress = {};
        this._reply = null;
        this._connected = false;
        this._visible = false;
        this._shutdown = null;
        this._ctl = new CtlClient();
        this._readyForOpen = false;
        this._pendingEntry = null;
        this._opening = null;
        this._screenSetup = null;
        this._mapped = false;
        this._dashboardNote = '';
        this._dashboard = new Dashboard({
            visible: () => this._visible && !this._shutdown,
            press: row => this._press(row, 0, true),
            status: note => { this._dashboardNote = note; this._render(); }
        });

        this._ctl.on('up', () => { this._connected = true; logger.info('connected to the Esagono service'); this._render(); });
        this._ctl.on('down', () => { this._connected = false; this._reply = null; logger.info('Esagono service not reachable'); this._render(); });
        this._ctl.on('state', (reply) => { this._reply = reply; this._render(); });
        this._ctl.on('refused', (why) => logger.warn('service refused: ' + why));

        this.on('shutdown', (reason) => this._stop(reason));
        this.on('error', (err) => logger.warn('OnlineApp error: ' + (err && err.message)));
        this.on('entryPointExecute', (uuid) => {
            this._pendingEntry = uuid || ENTRY_UUID;
            if (this._readyForOpen) this._open(this._pendingEntry);
        });
        this.on('changeVisibility', (data) => { if (data && data.visible === false) this._setVisible(false); });
    }

    async _init() {
        logger.info('Esagono Settings ID8 community 0.1.3 starting');
        this._ctl.connect();
        const data = this.getVisibilityData && this.getVisibilityData();
        const reason = (data && data.reason) || this.startReason;
        const foreground = FOREGROUND_REASONS.indexOf(String(reason)) >= 0 || !!this._pendingEntry;
        if (foreground || this.rhmiApplication) {
            try { await this._ensureScreen(); }
            catch (err) { logger.warn('screen setup: ' + err.message); }
        }
        if (foreground) {
            try { await bounded(() => this.registerActive(), 3000, 'active'); }
            catch (err) { logger.warn('active: ' + err.message); }
        }
        await this.initialized();
        this._readyForOpen = true;
        if (foreground || this._pendingEntry) {
            const last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
            return this._open(this._pendingEntry || last || ENTRY_UUID);
        }
    }

    _ensureScreen() {
        if (this._mapped) return Promise.resolve();
        if (this._screenSetup) return this._screenSetup;
        this._screenSetup = (async () => {
            for (let n = 0; !this.rhmiApplication && n < 150 && !this._shutdown; n++) await wait(100);
            if (this._shutdown || !this.rhmiApplication) throw new Error('ID8 RHMI not available');
            if (!this._state) await this._setupRhmi();
            if (typeof this._state.updateResources === 'function') {
                try { await bounded(() => this._state.updateResources(), 4000, 'resources'); }
                catch (err) { logger.warn('resources: ' + err.message); }
            }
            await bounded(() => this._registerEntryPoint(), 8000, 'entry point');
            this._mapped = true;
        })().then(() => { this._screenSetup = null; }, (err) => { this._screenSetup = null; throw err; });
        return this._screenSetup;
    }

    _setupRhmi() {
        const rhmi = this.rhmiApplication;
        this._state = rhmi.getByName(STATE);
        if (!this._state) return Promise.reject(new Error('uiDescription has no ' + STATE));
        this._comps[STATUS] = rhmi.getByName(STATUS);
        const graphic = rhmi.getByName('esgDashboard');
        const openGraphic = () => {
            if (!this._visible || this._shutdown) return;
            this._dashboardNote = '';
            this._dashboard.update(this._reply,this._connected);
            this._dashboard.start();
        };
        if (graphic) graphic.on('action', openGraphic);
        model.ROWS.forEach((row) => {
            const comp = rhmi.getByName(row.name);
            if (!comp) { logger.warn('uiDescription has no ' + row.name); return; }
            this._comps[row.name] = comp;
            try { this._byId[Number(comp.getId())] = row; } catch (e) { /* events from the component only */ }
            comp.on('action', () => this._press(row));
        });
        // presses can also arrive as the application's raw userEvent; _press keeps one of a pair
        rhmi.on('userEvent', (ev) => {
            if (ev && ev.eventType === 'ACTION' && graphic && Number(ev.sourceId) === Number(graphic.getId()) && !this._byId[Number(ev.sourceId)]) { openGraphic(); return; }
            const row = ev && ev.eventType === 'ACTION' && this._byId[Number(ev.sourceId)];
            if (row) this._press(row, Number((ev.parameterMap || {})[ROW_KEY]) || 0);
        });
        rhmi.on('applicationStackChanged', (stack) => {
            const keys = stack && typeof stack === 'object' ? Object.keys(stack) : [];
            if (keys.length) this._setVisible(Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP'));
        });
        rhmi.on('restoreHmi', () => { this._written = {}; this._render(); });
        this._state.on('visible', (ev) => {
            const v = ev && (ev.value === true || ev.value === 1 || ev.value === 'true');
            if (v) this._setVisible(true);
        });
        return Promise.resolve();
    }

    async _registerEntryPoint() {
        const descriptions = (this.appDescription && this.appDescription.application && this.appDescription.application.entryPoints) || [];
        const description = descriptions.find((d) => d.uuid === ENTRY_UUID) || { uuid: ENTRY_UUID };
        const entries = this.getEntryPoints ? this.getEntryPoints() || [] : [];
        const ours = entries.find((ep) => ep.getDescription && ep.getDescription().uuid === description.uuid);
        if (ours && typeof ours.init === 'function') await ours.init();
        await this.rhmiApplication.mapEntryState(description.uuid, this._state);
        if (ours && typeof ours.setAvailability === 'function') await ours.setAvailability('ENABLED');
        logger.info('entry point mapped ' + description.uuid);
    }

    _open(uuid) {
        if (this._shutdown || !this._readyForOpen) return Promise.resolve();
        if (this._opening) return this._opening;
        // Only this application's own entry point, never arbitrary HMI states.
        if (uuid !== ENTRY_UUID) return Promise.resolve();
        this._pendingEntry = null;
        this._opening = this._ensureScreen()
            .then(() => {
                if (this._shutdown) return;
                return bounded(() => this.rhmiApplication.openEntryState(uuid), 5000, 'openEntryState')
                    .then(() => this._setVisible(true));
            })
            .catch((err) => logger.warn('openEntryState failed: ' + err.message))
            .then(() => { this._opening = null; });
        return this._opening;
    }

    _setVisible(visible) {
        if (this._shutdown || this._visible === visible) return;
        this._visible = visible;
        if (visible) {
            this._written = {};
            this._ctl.request({ op: 'get' });
            this._ctl.watch(1000);          // the status line's live rpm while the screen is up
            this._render();
        } else { this._dashboard.stop(); this._ctl.watch(0); }
        const reports = visible ? [this.registerActive(), this.registerHmiVisible()]
            : [this.unregisterHmiVisible(), this.registerInactive()];
        reports.forEach((r) => Promise.resolve(r).catch((err) => logger.warn('app status report failed: ' + (err && err.message))));
    }

    _press(row, rowIndex, fromDashboard) {
        if (this._dashboard.active && !fromDashboard) return;
        if (fromDashboard && !this._dashboard.usable()) return;
        const now = Date.now();
        if (now - (this._lastPress[row.name] || 0) < 400) return;     // the same press by both paths
        this._lastPress[row.name] = now;
        if (!this._reply || !this._reply.settings) { logger.info('press ' + row.name + ' ignored: no service'); return; }
        const change = row.press(this._reply.settings);
        logger.info('press ' + row.name + ' -> ' + JSON.stringify(change));
        if (change === 'reset') this._ctl.request({ op: 'reset' });
        else this._ctl.request({ op: 'set', settings: change });
    }

    /* writes a cell only when its value changed */
    _set(name, cell, value, type) {
        const comp = this._comps[name];
        const key = name + '.' + cell;
        if (!comp || this._written[key] === value) return;
        this._written[key] = value;
        Promise.resolve(comp.setValue(0, cell, value, type))
            .catch((err) => logger.warn('render ' + key + ' failed: ' + (err && err.message)));
    }

    _render() {
        this._dashboard.update(this._reply,this._connected);
        if (!this.rhmiApplication || !this._state) return;
        this._set(STATUS, 'Text', (this._dashboardNote ? this._dashboardNote + ' | ' : '') + model.statusText(this._reply, this._connected), 'Text');
        const s = this._reply && this._reply.settings;
        model.ROWS.forEach((row) => {
            const v = s ? row.value(s) : '';
            // ID8's media-entry frequency slot is too narrow for these settings.
            // Use the wide primary cell, keeping the native row and its action.
            this._set(row.name, 'PrimaryText', v ? row.label + ': ' + v : row.label, 'Text');
            this._set(row.name, 'FrequencyText', '', 'Text');
            this._set(row.name, 'FrequencyVisible', false, 'Bool');
        });
        Promise.resolve(this.rhmiApplication.flush && this.rhmiApplication.flush()).catch(() => { /* next render */ });
    }

    _stop(reason) {
        if (this._shutdown) return this._shutdown;
        logger.info('shutting down (' + reason + ')');
        this._dashboard.stop();
        this._ctl.close();
        this._shutdown = Promise.resolve()
            .then(() => this.destroyBundles().catch((err) => logger.info('destroyBundles: ' + (err && err.message))))
            .then(() => process.exit(0));
        return this._shutdown;
    }
}

const app = new EsagonoSettings();
app.start().then(() => app._init()).catch((err) => {
    // stays up so the manager can stop or restart it
    logger.error('failed to start: ' + (err && err.message));
});

