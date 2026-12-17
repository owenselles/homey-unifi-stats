'use strict';

const https = require('https');

/**
 * Minimal UniFi Network client.
 * Works with UniFi OS consoles (UniFi Express, Cloud Gateway, UDM, UDR, ...) and
 * with the classic self-hosted Network Application. Uses a local account; the
 * console's self-signed certificate is accepted.
 */
class UnifiClient {

  constructor({ host, port, username, password, site }) {
    this.host = String(host || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    this.port = Number(port) || 443;
    this.username = username;
    this.password = password;
    this.site = String(site || 'default').trim() || 'default';
    this.agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
    this.cookie = null;
    this.csrf = null;
    this.unifiOs = null; // detected on login
  }

  _request(method, path, body) {
    const payload = body === undefined ? null : JSON.stringify(body);
    const headers = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.csrf) headers['X-CSRF-Token'] = this.csrf;

    return new Promise((resolve, reject) => {
      const req = https.request({
        host: this.host, port: this.port, path, method, headers, agent: this.agent, timeout: 15000,
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch (e) { /* not json */ }
          const setCookie = res.headers['set-cookie'];
          if (setCookie && setCookie.length) {
            this.cookie = setCookie.map(c => c.split(';')[0]).join('; ');
          }
          const csrf = res.headers['x-updated-csrf-token'] || res.headers['x-csrf-token'];
          if (csrf) this.csrf = csrf;
          resolve({ status: res.statusCode, json });
        });
      });
      req.on('timeout', () => req.destroy(new Error('Timeout connecting to ' + this.host)));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async login() {
    this.cookie = null;
    this.csrf = null;
    const creds = { username: this.username, password: this.password, remember: true };

    // UniFi OS console
    let res = await this._request('POST', '/api/auth/login', creds);
    if (res.status === 200) { this.unifiOs = true; return; }
    if (res.status === 401 || res.status === 403) {
      throw new Error('Invalid username or password. Use a local UniFi account without two-factor authentication.');
    }
    if (res.status === 429) throw new Error('Too many login attempts. Wait a few minutes and try again.');

    // Classic Network Application
    res = await this._request('POST', '/api/login', creds);
    if (res.status === 200) { this.unifiOs = false; return; }
    if (res.status === 400 || res.status === 401) throw new Error('Invalid username or password.');
    throw new Error(`Could not log in to UniFi (HTTP ${res.status}). Check the address and port.`);
  }

  _path(p) {
    return (this.unifiOs ? '/proxy/network' : '') + `/api/s/${encodeURIComponent(this.site)}${p}`;
  }

  async _api(method, p, body) {
    if (this.unifiOs === null) await this.login();
    let res = await this._request(method, this._path(p), body);
    if (res.status === 401 || res.status === 403) {
      await this.login();
      res = await this._request(method, this._path(p), body);
    }
    if (res.status === 404 || res.status === 400) {
      const msg = res.json && res.json.meta && res.json.meta.msg;
      if (msg === 'api.err.NoSiteContext') throw new Error(`Site "${this.site}" not found.`);
    }
    if (res.status !== 200 || !res.json) throw new Error(`UniFi request failed (HTTP ${res.status}).`);
    return res.json.data || [];
  }

  async getHealth() {
    return this._api('GET', '/stat/health');
  }

  async getSysinfo() {
    return this._api('GET', '/stat/sysinfo');
  }

  /** Bytes up and down through the WAN since local midnight. */
  async getTrafficToday() {
    const now = Date.now();
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const rows = await this._api('POST', '/stat/report/hourly.site', {
      attrs: ['wan-rx_bytes', 'wan-tx_bytes', 'time'], start: midnight.getTime(), end: now,
    });
    let rx = 0; let tx = 0;
    for (const r of rows) { rx += Number(r['wan-rx_bytes'] || 0); tx += Number(r['wan-tx_bytes'] || 0); }
    return { rx, tx };
  }

  async getClients() {
    return this._api('GET', '/stat/sta');
  }

  async getWlans() {
    const rows = await this._api('GET', '/rest/wlanconf');
    return rows.map(w => ({ id: w._id, name: w.name, enabled: w.enabled !== false, guest: w.is_guest === true }));
  }

  /** What a phone needs to join a network: its name, security, passphrase and whether it's hidden. */
  async getWlanJoin(id) {
    const rows = await this._api('GET', '/rest/wlanconf');
    const enabled = rows.filter(w => w.enabled !== false);
    const w = (id && rows.find(r => r._id === id)) || enabled.find(r => r.is_guest === true) || enabled[0];
    if (!w) return null;
    const sec = String(w.security || '').toLowerCase();
    return {
      id: w._id,
      ssid: w.name,
      security: sec === 'open' ? 'nopass' : sec === 'wep' ? 'WEP' : 'WPA',
      passphrase: sec === 'open' ? '' : (w.x_passphrase || ''),
      hidden: w.hide_ssid === true,
      enabled: w.enabled !== false,
      guest: w.is_guest === true,
    };
  }

  async setWlanEnabled(id, enabled) {
    await this._api('PUT', `/rest/wlanconf/${encodeURIComponent(id)}`, { enabled: !!enabled });
  }

  async runSpeedtest() {
    await this._api('POST', '/cmd/devmgr', { cmd: 'speedtest' });
  }

  /** One snapshot of everything the device shows. */
  async getStats() {
    const health = await this.getHealth();
    const by = name => health.find(s => s.subsystem === name) || {};
    const wan = by('wan'); const www = by('www'); const wlan = by('wlan'); const lan = by('lan');
    const mbit = v => (typeof v === 'number' ? Math.round((v * 8 / 1e6) * 10) / 10 : null);
    return {
      gatewayName: wan.gw_name || null,
      download: mbit(wan['rx_bytes-r']),
      upload: mbit(wan['tx_bytes-r']),
      online: (www.status || wan.status) === 'ok',
      latency: typeof www.latency === 'number' ? www.latency : null,
      speedtestDown: typeof www.xput_down === 'number' ? Math.round(www.xput_down) : null,
      speedtestUp: typeof www.xput_up === 'number' ? Math.round(www.xput_up) : null,
      wifiClients: typeof wlan.num_user === 'number' ? wlan.num_user + (wlan.num_guest || 0) : null,
      wiredClients: typeof lan.num_user === 'number' ? lan.num_user + (lan.num_guest || 0) : null,
      ispName: wan.isp_name || www.isp_name || null,
      speedtestLastrun: typeof www.speedtest_lastrun === 'number' ? www.speedtest_lastrun : null,
    };
  }

  destroy() {
    this.agent.destroy();
  }

}

module.exports = UnifiClient;
