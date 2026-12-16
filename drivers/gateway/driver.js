'use strict';

const Homey = require('homey');
const UnifiClient = require('../../lib/UnifiClient');

class GatewayDriver extends Homey.Driver {

  async onInit() {
    const flow = this.homey.flow;

    flow.getDeviceTriggerCard('internet_offline_for')
      .registerRunListener(async (args, state) => state.prevMin < args.minutes && state.min >= args.minutes);

    flow.getDeviceTriggerCard('download_above')
      .registerRunListener(async (args, state) => state.prev !== null && state.prev <= args.mbit && state.now > args.mbit);

    flow.getConditionCard('download_is_above')
      .registerRunListener(async args => (args.device.getCapabilityValue('wan_download') || 0) > args.mbit);

    const wlanAutocomplete = async (query, args) => {
      const wlans = await args.device.client.getWlans();
      const q = String(query || '').toLowerCase();
      return wlans
        .filter(w => w.name.toLowerCase().includes(q))
        .map(w => ({ id: w.id, name: w.name, description: w.enabled ? 'On' : 'Off' }));
    };

    flow.getConditionCard('wlan_is_enabled')
      .registerArgumentAutocompleteListener('wlan', wlanAutocomplete)
      .registerRunListener(async args => {
        const wlans = await args.device.client.getWlans();
        const w = wlans.find(x => x.id === args.wlan.id);
        if (!w) throw new Error(`WiFi network ${args.wlan.name} not found`);
        return w.enabled;
      });

    flow.getActionCard('set_wlan')
      .registerArgumentAutocompleteListener('wlan', wlanAutocomplete)
      .registerRunListener(async args => {
        await args.device.client.setWlanEnabled(args.wlan.id, args.state === 'on');
      });

    flow.getActionCard('run_speedtest')
      .registerRunListener(async args => {
        await args.device.client.runSpeedtest();
      });

    this.log('Gateway driver ready');
  }

  async onPair(session) {
    let found = null;

    session.setHandler('connect', async data => {
      const settings = {
        host: String(data.host || '').trim(),
        port: Number(data.port) || 443,
        username: String(data.username || '').trim(),
        password: String(data.password || ''),
        site: String(data.site || 'default').trim() || 'default',
      };
      if (!settings.host || !settings.username || !settings.password) {
        throw new Error(this.homey.__('pair.missing'));
      }
      const client = new UnifiClient(settings);
      try {
        const stats = await client.getStats();
        found = { settings, name: stats.gatewayName || 'UniFi Gateway' };
        return { name: found.name };
      } finally {
        client.destroy();
      }
    });

    session.setHandler('list_devices', async () => {
      if (!found) return [];
      const s = found.settings;
      return [{
        name: found.name,
        data: { id: `${s.host}:${s.port}/${s.site}` },
        settings: { ...s, interval: 30 },
      }];
    });
  }

}

module.exports = GatewayDriver;
