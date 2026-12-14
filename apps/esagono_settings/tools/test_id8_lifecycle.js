'use strict';
/* Offline lifecycle test. Simulated SDK and control socket, no vehicle I/O. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const EventEmitter = require('events');
const model = require('../src/settings_model.js');
const src = fs.readFileSync(path.join(__dirname, '../src/esagono_settings.js'), 'utf8');
const id = 'e2d7a9c4-1f63-4b8e-a5d0-3c9b6e71f284';
const pause = () => new Promise(r => setTimeout(r, 25));
async function scenario(mode) {
    const log = [], opened = [], requests = [];
    let app;
    class Comp extends EventEmitter {
        constructor(name) { super(); this.name = name; }
        getId() { return 1; }
        setValue() { return Promise.resolve(); }
        updateResources() { log.push('resources'); return Promise.resolve(); }
    }
    class Rhmi extends EventEmitter {
        constructor() { super(); this.items = {}; }
        getByName(name) { return this.items[name] || (this.items[name] = new Comp(name)); }
        mapEntryState(uuid) { assert.strictEqual(uuid, id); log.push('mapped'); return Promise.resolve(); }
        openEntryState(uuid) { opened.push(uuid); log.push('opened'); return Promise.resolve(); }
        flush() { return Promise.resolve(); }
    }
    class App extends EventEmitter {
        constructor() { super(); app = this; this.startReason = mode === 'background' ? 'BACKGROUND' : 'ENTRY_POINT'; this.rhmiApplication = mode === 'background' ? null : new Rhmi(); }
        start() { log.push('started'); if (mode === 'early-event') this.emit('entryPointExecute', id); return Promise.resolve(); }
        getEntryPoints() { return []; } // no wrapper; fallback maps the known entry UUID
        getLastExecutedEntryPointUuid() { return null; }
        registerActive() { log.push('active'); return Promise.resolve(); }
        registerHmiVisible() { return Promise.resolve(); }
        unregisterHmiVisible() { return Promise.resolve(); }
        registerInactive() { return Promise.resolve(); }
        initialized() { log.push('initialized'); return Promise.resolve(); }
    }
    class Ctl extends EventEmitter {
        connect() {}
        request(x) { requests.push(x); }
        watch() {}
        close() {}
    }
    const logger = { info() {}, warn(m) { log.push(m); }, error(m) { throw new Error(m); } };
    vm.runInNewContext(src, {require: p => p.includes('OnlineApp') ? App : p.includes('logging') ? {getSDKLogger: () => logger} : p.includes('ctl_client') ? {CtlClient: Ctl} : model, Promise, setTimeout, clearTimeout, Date, console, process});
    await pause();
    assert.strictEqual(log.filter(x => x === 'initialized').length, 1, mode);
    if (mode === 'background') {
        assert.strictEqual(opened.length, 0);
        app.rhmiApplication = new Rhmi();
        app.emit('entryPointExecute', id);
        await pause();
    }
    assert.deepStrictEqual(opened, [id], mode);
    assert.ok(log.indexOf('resources') < log.indexOf('mapped'));
    assert.ok(log.indexOf('mapped') < log.indexOf('opened'));
    assert.ok(log.indexOf('initialized') < log.indexOf('opened'));
    assert.ok(requests.every(x => x.op === 'get'), 'no setting writes during startup');
    app.emit('entryPointExecute', 'foreign-id');
    await pause();
    assert.deepStrictEqual(opened, [id], 'reject unrelated entry');
}
(async () => {
    for (const mode of ['foreground','early-event','background']) await scenario(mode);
    console.log('OK: foreground fallback, early event, delayed background-to-foreground, no startup setting writes');
})().catch(e => { console.error(e); process.exitCode = 1; });
