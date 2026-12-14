import Homey from 'homey';

class OccupancyDriver extends Homey.Driver {
  async onPairListDevices() {
    return [{ name: 'Occupancy Sensor', data: { id: 'house' } }];
  }
}

export = OccupancyDriver;
