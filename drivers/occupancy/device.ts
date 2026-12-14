import Homey from 'homey';
import type OccupancyApp from '../../app';

class OccupancyDevice extends Homey.Device {
  async onInit(): Promise<void> {
    (this.homey.app as OccupancyApp).attach(this);
  }

  async onUninit(): Promise<void> {
    (this.homey.app as OccupancyApp).detach(this);
  }
}

export = OccupancyDevice;
