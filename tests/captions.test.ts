import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES, hashtags, generateCaption, normalizeSettings, contactIssues } from '../src/captions';
const saved = {salon:'Sathee Hair and Bridal Studio',location:'Battaramulla Koswatta',booking:'+94712610012',instagram:'sathee_hair_and_bridal_studio'};
test('legacy booking numbers migrate to a phone field and locality remains the address fallback', () => {
  const settings = normalizeSettings(saved);
  assert.equal(settings.phone,'+94712610012'); assert.equal(settings.address,'');
  assert.match(settings.booking,/book your appointment/);
  const caption = generateCaption(settings,['makeup']);
  assert.match(caption,/📍 Battaramulla Koswatta/); assert.match(caption,/📞 \+94712610012/);
  assert.deepEqual(contactIssues(settings,caption),[]);
  assert.deepEqual(normalizeSettings(settings),settings);
});
test('makeup hashtags combine the salon, two real localities, and relevant services', () => {
  assert.deepEqual(hashtags(saved,['makeup']),['#SatheeHairAndBridalStudio','#Battaramulla','#Koswatta','#MakeupSriLanka','#OccasionMakeup']);
  assert.deepEqual(hashtags(saved,['makeup','hair']).slice(-2),['#MakeupSriLanka','#HairStyling']);
});
test('every service uses at most five unique, relevant tags without unrequested treatments', () => {
  for (const service of SERVICES) {
    const tags = hashtags(saved,[service.id]);
    assert.ok(tags.length <= 5); assert.equal(new Set(tags).size,tags.length);
    assert.ok(tags.includes(`#${service.tags[0]}`));
    const caption = generateCaption(saved,[service.id]);
    assert.ok([...caption].length < 2200); assert.match(caption,/Battaramulla Koswatta/);
    if (service.id !== 'keratin') assert.equal(caption.includes('#KeratinTreatment'),false);
    if (service.id !== 'bridal') assert.equal(caption.includes('#SriLankanBride'),false);
  }
});
test('configured brands and locations are respected and tags are deduplicated', () => {
  const settings = {...saved,brandHashtag:'#MySalon',localHashtags:'#Battaramulla #battaramulla',address:'12 Sample Road, Koswatta',phone:'+94 71 261 0012',booking:'Call to book.'};
  const caption = generateCaption(settings,['keratin']);
  assert.match(caption,/12 Sample Road, Koswatta/); assert.match(caption,/\+94 71 261 0012/);
  assert.equal(hashtags(settings,['keratin']).filter(value => value.toLowerCase() === '#battaramulla').length,1);
  assert.deepEqual(contactIssues(settings,caption),[]);
  assert.ok(contactIssues(settings,'A caption without contacts').length >= 2);
});
