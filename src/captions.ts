import type { ServiceId, Settings } from './types';

export const SERVICES: { id: ServiceId; label: string; keyword: string; tags: string[]; hook: string }[] = [
  { id:'general',label:'Salon showcase',keyword:'salon styling',tags:['SriLankaSalon','BeautySalon'],hook:'A little time for you. A look to remember. ✨' },
  { id:'makeup',label:'Makeup',keyword:'makeup',tags:['MakeupSriLanka','OccasionMakeup'],hook:'Make your next occasion a little more special. ✨' },
  { id:'hair',label:'Hairstyling',keyword:'hairstyling',tags:['HairStyling','HairSalonSriLanka'],hook:'A hairstyle that brings your whole look together. ✨' },
  { id:'bridal',label:'Bridal styling',keyword:'bridal styling',tags:['BridalMakeup','SriLankanBride'],hook:'For a day you will always remember. ✨' },
  { id:'manicure',label:'Manicure',keyword:'manicure',tags:['Manicure','NailCare'],hook:'A little care, right down to your fingertips. ✨' },
  { id:'pedicure',label:'Pedicure',keyword:'pedicure',tags:['Pedicure','FootCare'],hook:'Make a little time for your feet. ✨' },
  { id:'dressing',label:'Saree dressing',keyword:'saree dressing',tags:['SareeDraping','SareeStyling'],hook:'The finishing touches make the look. ✨' },
  { id:'straightening',label:'Hair straightening',keyword:'hair straightening',tags:['HairStraightening','StraightHair'],hook:'A fresh finish for your next chapter. ✨' },
  { id:'keratin',label:'Keratin treatment',keyword:'keratin treatment',tags:['KeratinTreatment','HairCareSriLanka'],hook:'A little extra attention for your hair. ✨' }
];
export function normalizeSettings(settings: Settings): Settings {
  const legacyPhone = /^\+?[\d\s().-]{7,}$/.test(settings.booking.trim()) ? settings.booking.trim() : '';
  return {
    ...settings,
    phone: settings.phone ?? legacyPhone,
    address: settings.address ?? '',
    booking: legacyPhone ? 'Call or message us to book your appointment.' : settings.booking,
    brandHashtag: settings.brandHashtag ?? `#${tag(settings.salon.trim().split(/\s+/).map(word => word.charAt(0).toLocaleUpperCase() + word.slice(1)).join('')) || 'YourSalon'}`,
    localHashtags: settings.localHashtags ?? settings.location.split(/[\s,]+/).filter(Boolean).slice(0,2).map(part => `#${tag(part)}`).join(' ')
  };
}
function tag(value: string): string { return value.replace(/[^\p{L}\p{N}_]/gu,''); }
function tokens(value: string): string[] { return value.split(/[\s,]+/).map(tag).filter(Boolean); }
export function serviceList(ids: ServiceId[]): typeof SERVICES {
  const chosen = SERVICES.filter(service => ids.includes(service.id) && (service.id !== 'general' || ids.length === 1));
  return chosen.length ? chosen : [SERVICES[0]];
}
export function hashtags(settings: Settings, ids: ServiceId[]): string[] {
  const config = normalizeSettings(settings);
  const services = serviceList(ids);
  const brand = tokens(config.brandHashtag || '').slice(0,1);
  const local = tokens(config.localHashtags || '').slice(0,2);
  // Give each shown service one tag first. Fill remaining slots with secondary service tags.
  const candidates = [...brand,...local,...services.map(service => service.tags[0]),...services.flatMap(service => service.tags.slice(1))];
  const seen = new Set<string>();
  return candidates.filter(value => { const key = value.toLocaleLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0,5).map(value => `#${value}`);
}
export function generateCaption(settings: Settings, ids: ServiceId[] = ['general']): string {
  const config = normalizeSettings(settings);
  const services = serviceList(ids);
  const names = services.map(service => service.keyword);
  const description = names.length < 2 ? names[0] : `${names.slice(0,-1).join(', ')} and ${names.at(-1)}`;
  return [services[0].hook,`${description[0].toUpperCase()}${description.slice(1)} by ${config.salon || 'our salon'}${config.location ? ` in ${config.location}` : ''}.`,
    [config.address || config.location ? `📍 ${config.address || config.location}` : '',config.phone ? `📞 ${config.phone}` : '',config.booking || 'Message us to book your appointment.'].filter(Boolean).join('\n'),
    hashtags(config,ids).join(' ')
  ].filter(Boolean).join('\n\n');
}
export function contactIssues(settings: Settings, caption: string): string[] {
  const config = normalizeSettings(settings);
  const issues: string[] = [];
  const digits = (value: string) => value.replace(/\D/g,'');
  if (!config.phone?.trim() || !/^\d{7,15}$/.test(digits(config.phone))) issues.push('Save a valid salon phone number in Setup.');
  else if (!digits(caption).includes(digits(config.phone))) issues.push('Include the saved salon phone number in the caption.');
  const address = (config.address || config.location).trim();
  if (!address) issues.push('Save the salon address or town in Setup.');
  else if (!caption.toLocaleLowerCase().includes(address.toLocaleLowerCase())) issues.push('Include the saved salon address or town in the caption.');
  return issues;
}
