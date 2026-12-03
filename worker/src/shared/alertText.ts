import { formatTemp } from './format';
import { DEFAULT_LOCALE, type Locale } from './locale';

export type AlertCode = 'temp_alarm' | 'sensor_fault' | 'no_data_device' | 'no_data_fridge' | 'power_outage';

export type AlertParams = Record<string, string | number | null | undefined>;

const EN: Record<AlertCode, { title: string; body: string; recoveryTitle: string; recoveryBody: string; recoveryBodyAck: string }> = {
  temp_alarm: {
    title: 'Temperature: {name}',
    body: '{name}: {value} °C, outside the alarm range ({min} … {max} °C).',
    recoveryTitle: 'Resolved: Temperature: {name}',
    recoveryBody: 'The condition is back to normal. Review and dismiss the alert in the app.',
    recoveryBodyAck: 'The condition is back to normal.',
  },
  sensor_fault: {
    title: 'Probe fault: {name}',
    body: '{name}: the probe is not giving valid readings ({status}). Check the cable and the probe.',
    recoveryTitle: 'Resolved: Probe fault: {name}',
    recoveryBody: 'The condition is back to normal. Review and dismiss the alert in the app.',
    recoveryBodyAck: 'The condition is back to normal.',
  },
  no_data_device: {
    title: 'No data: {name}',
    body: 'The device {name} has not sent readings for {ago}. Check power, Wi-Fi or the microcontroller.',
    recoveryTitle: 'Resolved: No data: {name}',
    recoveryBody: 'The condition is back to normal. Review and dismiss the alert in the app.',
    recoveryBodyAck: 'The condition is back to normal.',
  },
  no_data_fridge: {
    title: 'No data: {name}',
    body: '{name} has been missing from the readings for {ago}.',
    recoveryTitle: 'Resolved: No data: {name}',
    recoveryBody: 'The condition is back to normal. Review and dismiss the alert in the app.',
    recoveryBodyAck: 'The condition is back to normal.',
  },
  power_outage: {
    title: 'Power outage: {name}',
    body: 'No mains voltage{voltage} for {ago}. Fridges may be off: check the electrical panel.',
    recoveryTitle: 'Resolved: Power outage: {name}',
    recoveryBody: 'The condition is back to normal. Review and dismiss the alert in the app.',
    recoveryBodyAck: 'The condition is back to normal.',
  },
};

const ES: typeof EN = {
  temp_alarm: {
    title: 'Temperatura: {name}',
    body: '{name}: {value} °C, fuera del rango de alarma ({min} … {max} °C).',
    recoveryTitle: 'Resuelto: Temperatura: {name}',
    recoveryBody: 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.',
    recoveryBodyAck: 'La condición ha vuelto a la normalidad.',
  },
  sensor_fault: {
    title: 'Fallo de sonda: {name}',
    body: '{name}: la sonda no da lecturas válidas ({status}). Revisa el cable y la sonda.',
    recoveryTitle: 'Resuelto: Fallo de sonda: {name}',
    recoveryBody: 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.',
    recoveryBodyAck: 'La condición ha vuelto a la normalidad.',
  },
  no_data_device: {
    title: 'Sin datos: {name}',
    body: 'El equipo {name} no envía lecturas desde hace {ago}. Revisa luz, Wi-Fi o el microcontrolador.',
    recoveryTitle: 'Resuelto: Sin datos: {name}',
    recoveryBody: 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.',
    recoveryBodyAck: 'La condición ha vuelto a la normalidad.',
  },
  no_data_fridge: {
    title: 'Sin datos: {name}',
    body: '{name} no aparece en las lecturas desde hace {ago}.',
    recoveryTitle: 'Resuelto: Sin datos: {name}',
    recoveryBody: 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.',
    recoveryBodyAck: 'La condición ha vuelto a la normalidad.',
  },
  power_outage: {
    title: 'Sin corriente: {name}',
    body: 'No hay tensión de red{voltage} desde hace {ago}. Las neveras pueden estar apagadas: revisa el cuadro eléctrico.',
    recoveryTitle: 'Resuelto: Sin corriente: {name}',
    recoveryBody: 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.',
    recoveryBodyAck: 'La condición ha vuelto a la normalidad.',
  },
};

const DICT = { en: EN, es: ES };

function fill(template: string, params: AlertParams, locale: Locale): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params[k];
    if (v === null || v === undefined || v === '') return k === 'voltage' || k === 'min' || k === 'max' ? '—' : '';
    return String(v);
  });
}

export function isAlertCode(v: unknown): v is AlertCode {
  return typeof v === 'string' && v in EN;
}

export function formatAlertParams(code: AlertCode, raw: AlertParams, locale: Locale): AlertParams {
  const p: AlertParams = { ...raw };
  if (typeof raw.value === 'number') p.value = formatTemp(raw.value, typeof raw.step === 'number' ? raw.step : 0.5, locale);
  if (typeof raw.min === 'number') p.min = formatTemp(raw.min, 0.01, locale);
  if (raw.min === null) p.min = '—';
  if (typeof raw.max === 'number') p.max = formatTemp(raw.max, 0.01, locale);
  if (raw.max === null) p.max = '—';
  if (typeof raw.voltage_v === 'number') p.voltage = locale === 'es' ? ` (${Math.round(raw.voltage_v)} V)` : ` (${Math.round(raw.voltage_v)} V)`;
  else if (!p.voltage) p.voltage = '';
  return p;
}

export function alertTitle(code: AlertCode, params: AlertParams, locale: Locale = DEFAULT_LOCALE): string {
  return fill(DICT[locale][code].title, formatAlertParams(code, params, locale), locale);
}

export function alertBody(code: AlertCode, params: AlertParams, locale: Locale = DEFAULT_LOCALE): string {
  return fill(DICT[locale][code].body, formatAlertParams(code, params, locale), locale);
}

export function recoveryTitle(code: AlertCode, params: AlertParams, locale: Locale = DEFAULT_LOCALE): string {
  return `✅ ${fill(DICT[locale][code].recoveryTitle, formatAlertParams(code, params, locale), locale)}`;
}

export function recoveryBody(code: AlertCode, params: AlertParams, locale: Locale, acknowledged: boolean): string {
  return acknowledged ? DICT[locale][code].recoveryBodyAck : DICT[locale][code].recoveryBody;
}

export function parseAlertParams(json: string | null | undefined): AlertParams {
  if (!json) return {};
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
