'use strict';

const Homey = require('homey');

class UnifiStatsApp extends Homey.App {

  async onInit() {
    this.log('UniFi Network Stats started');
  }

}

module.exports = UnifiStatsApp;
