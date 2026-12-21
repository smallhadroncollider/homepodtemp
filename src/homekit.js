import { randomBytes, randomInt } from 'node:crypto';
import hap from 'hap-nodejs';

const { Accessory, Service, Characteristic, Categories, HAPStorage, uuid } = hap;

const INVALID_PINCODES = [
  '000-00-000',
  '111-11-111',
  '222-22-222',
  '333-33-333',
  '444-44-444',
  '555-55-555',
  '666-66-666',
  '777-77-777',
  '888-88-888',
  '999-99-999',
  '123-45-678',
  '876-54-321',
];

export function generatePincode() {
  for (;;) {
    const digits = String(randomInt(0, 100000000)).padStart(8, '0');
    const pincode = `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
    if (!INVALID_PINCODES.includes(pincode)) {
      return pincode;
    }
  }
}

export function generateUsername() {
  const bytes = randomBytes(6);
  bytes[0] = (bytes[0] | 0x02) & 0xfe;
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

export function createTriggerSwitch({ name, pulseMs }) {
  const accessory = new Accessory(name, uuid.generate(`homepodtemp:${name}`));
  accessory
    .getService(Service.AccessoryInformation)
    .setCharacteristic(Characteristic.Manufacturer, 'homepodtemp')
    .setCharacteristic(Characteristic.Model, 'Interval Trigger')
    .setCharacteristic(Characteristic.SerialNumber, 'homepodtemp-1');

  const service = accessory.addService(Service.Switch, name);
  const on = service.getCharacteristic(Characteristic.On);
  let resetTimer = null;

  function scheduleReset() {
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
    }
    resetTimer = setTimeout(() => {
      resetTimer = null;
      on.updateValue(false);
    }, pulseMs);
  }

  on.onSet((value) => {
    if (value) {
      scheduleReset();
    }
  });

  return {
    accessory,
    isOn() {
      return on.value === true;
    },
    pulse() {
      on.updateValue(true);
      scheduleReset();
    },
    async publish({ storagePath, username, pincode, port }) {
      HAPStorage.setCustomStoragePath(storagePath);
      await accessory.publish({ username, pincode, port, category: Categories.SWITCH });
    },
    async unpublish() {
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
      await accessory.unpublish();
    },
  };
}
