# Esagono Settings ID8 — community compatibility experiment

This independent source catalog contains only the Esagono Settings application. It does not install or modify Esagono Cluster, Cluster Renderer, Overlays, firmware, vehicle coding or Car Lyrics. The existing Esagono Cluster service must already be installed. Do not accept any proposed changes to shared components.

## Changes

Based on the MIT-licensed [AQ_MGU snapshot 538cedb](https://github.com/tiraUnderCode23/AQ_MGU/tree/538cedbcd2cd3e34ed2ea653756b1ba423c90835/apps/_sources/grabandrey-esagono-cluster), original [Esagono](https://github.com/grabandrey/esagono-cluster) by grabandrey. Retains the application ID and entry-point UUID. Community version 0.1.1 is not an official release.

- Add documented ID8 HMI, resource and entry-point platform interfaces matching the working AQ ID8 application port; no extra vehicle signal access.
- Explicitly await SDK startup, handle foreground launches and delayed RHMI availability, load screen resources, map the existing entry point even if its wrapper is absent, and open it after initialization.
- Add bounded UI operations and retain original setting controls and service communication. No automatic writes to cluster settings on startup.

## Status

Experimental. A reported ID8 installation could start the app process and Esagono service, but tapping the icon did not open the screen. The exact cause has not been proven. Offline syntax, generated manifest parity, and mock-SDK lifecycle tests passed (foreground, early entry event, background to foreground, no configuration writes during startup). The target SDK, physical hardware, actual screen rendering and safe interaction with other applications have not been tested.

Do not test while driving. Do not use the added widget if any original cluster warnings or gauges are obscured. Stop on unexpected dependency changes or display behavior.

## Installation (only after review)

Add this catalog as a separate GitHub source, main branch, with the existing Esagono Cluster and other sources retained. Review the exact update: only Esagono Settings should change. The app ID matches the existing settings app, so this replaces that app alone; it does not create a second tile. To roll back, select the original source and its version 0.1.0 (if the Store allows downgrade), or remove only the settings app and reinstall from the original source after reviewing dependencies.

## Tests

`node apps/esagono_settings/tools/test_id8_lifecycle.js` runs against a simulated SDK and socket; no vehicle I/O. The original upstream model test requires the original service checkout, which is deliberately not included here.

## Credits

Original Esagono by grabandrey; AQ_MGU contributors for the catalog and ID8 port examples. MIT license and original notices retained. Not endorsed by BMW.
