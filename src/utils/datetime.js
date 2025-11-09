const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');

dayjs.extend(utc);
dayjs.extend(timezone);

const DEFAULT_TZ = process.env.APP_TZ || 'UTC';
dayjs.tz.setDefault(DEFAULT_TZ);

const DISPLAY_FORMAT = 'DD MMM YYYY, HH:mm';

const ensureTime = (time) => {
  if (!time) return null;
  return time.length === 5 ? `${time}:00` : time;
};

const combineDateTime = (date, time) => {
  if (!date) return null;
  const safeTime = ensureTime(time) || '00:00:00';
  const instance = dayjs.tz(`${date}T${safeTime}`, DEFAULT_TZ);
  return instance.isValid() ? instance : null;
};

const normalizeDateTime = (value) => {
  if (!value) return null;
  if (value.isValid) return value.tz(DEFAULT_TZ);
  if (value instanceof Date) {
    const instance = dayjs(value).tz(DEFAULT_TZ);
    return instance.isValid() ? instance : null;
  }
  const instance = dayjs.tz(value, DEFAULT_TZ);
  return instance.isValid() ? instance : null;
};

const formatDateTime = (value) => {
  const instance = normalizeDateTime(value);
  return instance ? instance.format(DISPLAY_FORMAT) : '';
};

const toIsoString = (value) => {
  const instance = normalizeDateTime(value);
  return instance ? instance.toISOString() : null;
};

module.exports = {
  dayjs,
  DEFAULT_TZ,
  DISPLAY_FORMAT,
  combineDateTime,
  formatDateTime,
  toIsoString,
  normalizeDateTime,
};

