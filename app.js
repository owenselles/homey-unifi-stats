'use strict';

const Homey = require('homey');

class UnifiStatsApp extends Homey.App {

  async onInit() {
    this.log('UniFi Network Stats started');
    // The Wi-Fi widget's network picker: the console's networks, the guest ones first.
    this.homey.dashboards.getWidget('wifi').registerSettingAutocompleteListener('network', async (query) => {
      const d = this.homey.drivers.getDriver('gateway').getDevices()[0];
      if (!d || !d.client) return [];
      const q = String(query || '').toLowerCase();
      const rows = await d.client.getWlans();
      return rows
        .filter(w => !q || String(w.name).toLowerCase().includes(q))
        .sort((a, b) => Number(b.guest) - Number(a.guest))
        .map(w => ({ id: w.id, name: w.name, description: [w.guest ? 'Gasten' : '', w.enabled ? '' : 'uit'].filter(Boolean).join(', ') }));
    });
  }

}

module.exports = UnifiStatsApp;
