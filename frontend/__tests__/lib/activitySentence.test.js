import { activitySentence } from '../../lib/activity/activitySentence';
import { buildMessages } from '../../lib/i18n';
import cases from '../../lib/activity/activityCases.json';

describe('activitySentence', () => {
  for (const lang of ['en', 'de']) {
    it.each(cases.cases.map((c) => [c.entry.action, c.entry.object_type, c]))(
      `phrases %s %s in ${lang}`,
      (_action, _type, c) => {
        expect(activitySentence(c.entry, buildMessages(lang))).toBe(c[lang]);
      },
    );
  }

  it('covers every recorded action in all languages', () => {
    const keys = Object.keys(buildMessages('en')).filter((key) => key.startsWith('activity.'));
    expect(keys.sort()).toEqual([
      'activity.calendar_event.created', 'activity.calendar_event.deleted', 'activity.calendar_event.removed_occurrence', 'activity.calendar_event.updated',
      'activity.household_template.applied', 'activity.shopping_item.added', 'activity.shopping_item.checked', 'activity.shopping_item.moved',
      'activity.shopping_list.created', 'activity.shopping_list.renamed', 'activity.shopping_list.updated', 'activity.task.completed', 'activity.task.created',
    ]);
    for (const lang of ['fr', 'pl', 'ga']) {
      const messages = buildMessages(lang);
      for (const key of keys) expect(messages[key]).toContain('{name}');
    }
  });
});
