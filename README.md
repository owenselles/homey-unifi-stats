# UniFi Network Stats for Homey

A Homey Pro app that shows live internet and network statistics from your UniFi gateway, so you can put them on a Homey dashboard and use them in Flows.

Works with UniFi OS consoles (UniFi Express, Express 7, Cloud Gateway, Dream Machine, Dream Router) and with a self-hosted UniFi Network Application. Everything runs locally on your own network.

## What you get

**Device values** (all logged in Insights)

- Download and upload speed right now (Mbit/s)
- Data downloaded and uploaded today (GB)
- Internet offline alarm
- Latency (ms)
- WiFi clients and wired clients
- Results of the gateway's latest speed test

**Flow cards**

| Type | Card |
| --- | --- |
| When | Internet has been offline for X minutes |
| When | Download rose above X Mbit/s |
| When | A speed test finished (download, upload, latency as tags) |
| When | A new device joined the network (name, MAC, IP, network as tags) |
| And | Download is above/below X Mbit/s |
| And | WiFi network is on/off |
| Then | Turn a WiFi network on or off |
| Then | Run a speed test |

## Requirements

- Homey Pro (2023 or later) or Homey Pro mini, firmware 12.0 or newer
- A **local** UniFi account with admin rights and **no two-factor authentication**. In UniFi, go to Admins & Users, add an admin, choose *Local Only* and *Full* privileges.

## Install

This app is not in the Homey App Store. Install it with the [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started):

```bash
npm install -g homey
git clone https://github.com/owenselles/homey-unifi-stats.git
cd homey-unifi-stats
homey login
homey select
homey app install
```

Then in the Homey app: **+ > Add device > UniFi Network Stats > UniFi Gateway**, and fill in:

| Field | Value |
| --- | --- |
| Address | IP of your console, usually `192.168.1.1` |
| Port | `443` for UniFi OS consoles, `8443` for a self-hosted Network Application |
| Username / Password | your local UniFi account |
| Site | `default` unless you use multiple sites |

## How it works

The app logs in to the UniFi Network API with your local account (the console's self-signed certificate is accepted) and polls every 30 seconds:

- `stat/health` for live WAN throughput, latency, client counts and speed test results
- `stat/report/hourly.site` every 5 minutes for today's traffic
- `stat/sta` every 2 minutes to detect new devices
- `rest/wlanconf` for listing and toggling WiFi networks

The poll interval and connection details can be changed in the device settings.

## Notes

- Tested on a UniFi Express 7 running UniFi OS. Reports from other hardware are welcome via Issues.
- The first time the device runs, every device already on your network is remembered, so the "new device" Flow only fires for devices that join later.
- Turning off the WiFi network your Homey or phone is connected to will disconnect them. Use the WiFi toggle for guest or IoT networks.

## License

MIT, see [LICENSE](LICENSE).
