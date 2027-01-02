// Bluetooth link to the table demo's ESP32 (demo/esp32_lane_demo). Used only in table-demo mode.
export const SERVICE = '7b1f0001-5c3a-4f0e-9a52-1a2e6c9d0e10', ANGLE = '7b1f0002-5c3a-4f0e-9a52-1a2e6c9d0e10';
export const RELEASE = 32767, MAX_WHEEL_DEG = 34;

/** Wheel angle in degrees (+ left), or null for "no lane", as the two bytes the ESP32 expects. */
export function encode(angleDeg, gain = 1) {
  const v = new DataView(new ArrayBuffer(2));
  v.setInt16(0, Number.isFinite(angleDeg) ? Math.round(Math.max(-MAX_WHEEL_DEG, Math.min(MAX_WHEEL_DEG, angleDeg * gain)) * 10) : RELEASE, true);
  return v;
}

export class MotorLink {
  constructor({ bluetooth = globalThis.navigator?.bluetooth, onChange = () => {} } = {}) { this.bt = bluetooth; this.onChange = onChange; this.state = 'off'; this.busy = false; }
  #set(s) { this.state = s; this.onChange(s); }

  /** Must be called straight from a tap. */
  async connect() {
    if (!this.bt) throw new Error('This browser has no Bluetooth. On iPhone, open this page in the free Bluefy app. On a laptop, use Chrome or Edge.');
    this.#set('connecting');
    try {
      this.device = await this.bt.requestDevice({ filters: [{ services: [SERVICE] }] });
      this.device.addEventListener('gattserverdisconnected', () => { this.ch = null; this.#set('off'); });
      this.ch = await (await (await this.device.gatt.connect()).getPrimaryService(SERVICE)).getCharacteristic(ANGLE);
      this.#set('on');
    } catch (e) { this.ch = null; this.#set('off'); if (e?.name !== 'NotFoundError') throw e; }   // NotFound = they closed the list
  }

  /** Sends the newest angle; if the last one is still going out, this one is dropped, never queued. */
  async send(angleDeg, gain) {
    if (!this.ch || this.busy) return false;
    this.busy = true;
    try { const d = encode(angleDeg, gain); await (this.ch.writeValueWithoutResponse ? this.ch.writeValueWithoutResponse(d) : this.ch.writeValue(d)); return true; }
    catch { return false; } finally { this.busy = false; }
  }
  async close() { await this.send(null); this.device?.gatt?.disconnect(); this.ch = null; this.#set('off'); }
}
