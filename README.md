# Homebridge Watts Thermostat

This plugin provides Homebridge functionality to control some Watts Thermostats. It was developed and tested with SunStat Core Plus for a heated floor.

[![Build and Lint](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/build.yml/badge.svg)](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/build.yml)
[![CodeQL](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/codeql-analysis.yml/badge.svg)](https://github.com/spurpoint/homebridge-watts-thermostat/actions/workflows/codeql-analysis.yml)

[![verified-by-homebridge](https://badgen.net/badge/homebridge/unverified)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
![Snyk Vulnerabilities for npm package](https://img.shields.io/snyk/vulnerabilities/npm/homebridge-watts-thermostat)
![npm](https://img.shields.io/npm/dm/homebridge-watts)


### Current device types

Tested and validated
- SunStat Command Plus: 

Untested, but may work:
- tekmar WiFi Setpoint Control 170.
- tekmar WiFi Thermostats 561, 562, 563, 564, 564B.
- tekmar WiFi Snow Melting Control 670 and 671.
- SunStat Connect Thermostat.
- SunStat Connect Plus.

### Config

You will need to provide a ClientID and Refresh Token for your device, by sniffing the API transactions from your mobile Watts app.

https://medium.com/testvagrant/intercept-ios-android-network-calls-using-mitmproxy-4d3c94831f62

  1. Start 'mitmproxy' in terminal
  2. Get IP address of computer for Wifi
  3. 10.0.0.34
  4. On iPhone, go to settings for connected Wifi
    a. Manual Proxy
    b. 10.0.0.34
    c. Port: 8080
  5. In Safari, go to 'https://mitm.it' and download the appropriate certificate
  6. Open Watts app and login
  7. In the mitmproxy in your terminal, click on Login/Auth message(s)
  8. ClientID can be found in the Request
  9. Refresh token can be found in the Response
