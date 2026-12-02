# NeoGuardian NICU Demo

A responsive dashboard prototype for a neonatal monitoring concept. Open `index.html` directly in a browser to run the local demo; it requires no install or build step.

## Public demos

- [NeoGuardian overview demo](https://roobeshwar2007-art.github.io/neoguardian-nicu-demo/)
- [Detailed dashboard demo](https://roobeshwar2007-art.github.io/neoguardian-nicu-demo/neoguardian-dashboard/)

The detailed dashboard is a frontend-only concept preview. Its waveforms, readings, sensor/controller states, risk scores, failover behavior, and records are synthetic; its threshold-based score examples are not a trained or clinically validated model. The ECG-style trace is illustrative and is not connected to an ECG sensor.

## Demo behavior

- Five numeric readings update with synthetic sample values; use **Pause demo** to freeze them.
- The UI presents six demo channels. The described hardware inventory currently contains four sensor modules: MAX30102, DS18B20, respiratory sound sensor, and HX711.
- The ECG-style trace is only a visual mockup. No ECG sensor input is included.
- Patient switching, trend ranges, and ESP32 failover are frontend-only demonstrations.

**Not clinically validated. Not for diagnosis, treatment, or patient monitoring.** All readings, trends, connection states, and risk labels are synthetic. Use approved medical devices and qualified clinical judgment for patient care.
