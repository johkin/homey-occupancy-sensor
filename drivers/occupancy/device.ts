import Homey from 'homey';
import type OccupancyApp from '../../app';
import { modes, type Mode } from '../../src/config';

class OccupancyDevice extends Homey.Device {
  async onInit(): Promise<void> {
    const app = this.homey.app as OccupancyApp;
    // Devices paired on older versions retain their existing capability list.
    for (const id of ['mode_control', 'button.resume_automatic']) {
      if (this.hasCapability(id)) await this.removeCapability(id);
    }
    for (const id of ['last_mode_change', 'occupancy_history', 'current_house_mode']) {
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
