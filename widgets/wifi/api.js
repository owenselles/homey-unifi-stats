'use strict';

/** The first gateway's client (one console per house in practice). */
function client(homey) {
  const d = homey.drivers.getDriver('gateway').getDevices()[0];
  if (!d || !d.client) throw new Error('No UniFi gateway');
  return d.client;
}

module.exports = {
  async getJoin({ homey, query }) {
    const id = query && typeof query.network === 'string' ? query.network : '';
    const w = await client(homey).getWlanJoin(id);
    return w || { ssid: null };
  },
};
