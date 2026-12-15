import Homey from 'homey';
import type OccupancyApp from '../../app';
import { modes, type Mode } from '../../src/config';

const resumeButton = 'button.resume_automatic';

class OccupancyDevice extends Homey.Device {
  async onInit(): Promise<void> {
    const app = this.homey.app as OccupancyApp;
    // Devices paired on older versions retain their existing capability list.
    for (const id of ['mode_control', resumeButton, 'last_mode_change']) {
      if (!this.hasCapability(id)) await this.addCapability(id);
    }
    this.registerCapabilityListener('house_mode', async value => {
      if (!modes.some(mode => mode === value)) throw new Error('Invalid home mode.');
      await app.setMode(value as Mode, 'manual-device');
    });
    this.registerCapabilityListener(resumeButton, () => app.resumeAutomatic());
    app.attach(this);
  }

  async onUninit(): Promise<void> {
    (this.homey.app as OccupancyApp).detach(this);
  }
}

export = OccupancyDevice;
