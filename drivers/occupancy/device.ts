import Homey from 'homey';
import type OccupancyApp from '../../app';
import { modes, type Mode } from '../../src/config';
import { modeHistoryCapability } from '../../src/device-capabilities';

class OccupancyDevice extends Homey.Device {
  async onInit(): Promise<void> {
    const app = this.homey.app as OccupancyApp;
    // Keep retired custom capability schemas in Homey Compose so saved devices can reach onInit.
    for (const id of ['mode_control', 'button.resume_automatic', 'last_mode_change', 'occupancy_history']) {
      if (this.hasCapability(id)) await this.removeCapability(id);
    }
    for (const id of ['current_house_mode', ...modes.map(modeHistoryCapability)]) {
      if (!this.hasCapability(id)) await this.addCapability(id);
    }
    this.registerCapabilityListener('house_mode', async value => {
      if (!modes.some(mode => mode === value)) throw new Error('Invalid home mode.');
      await app.setMode(value as Mode, 'manual-device');
    });
    app.attach(this);
  }

  async onUninit(): Promise<void> {
    (this.homey.app as OccupancyApp).detach(this);
  }
}

export = OccupancyDevice;
