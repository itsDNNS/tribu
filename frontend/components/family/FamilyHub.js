import { useEffect, useMemo, useState } from 'react';
import { Cake, ChevronRight, Gift, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrentMinute } from '../../hooks/useCurrentMinute';
import { useDayPlan } from '../../hooks/useDayPlan';
import { useRewards } from '../../hooks/useRewards';
import { useCurrentTasks } from '../../hooks/useTasks';
import { apiGetGifts } from '../../lib/api';
import { CurrencyIcon } from '../../lib/currency-icons';
import { currencyName } from '../../lib/rewards';
import { buildFamily } from '../../lib/family/buildFamily';
import { handOff } from '../../lib/handoff';
import { t, tc } from '../../lib/i18n';
import { NO_HIDDEN_AREAS } from '../../lib/navigation';
import { getMemberColor } from '../../lib/member-colors';
import { clock, isoDate } from '../../lib/today/todayFormat';
import HouseholdActivityFeed from '../HouseholdActivityFeed';
import ListPlaceholder from '../ListPlaceholder';
import MemberAvatar from '../MemberAvatar';

function Person({ member, index, person, dayKnown, ctx }) {
  const { messages, locale, timeFormat, currency, setActiveView } = ctx;
  const name = member.display_name?.split(' ')[0] || member.display_name;
  const detailsId = `family-day-${member.user_id}`;
  const { next, overdue, dueToday, goal } = person;
  // What still matters today; tasks for later wait on the task page.
  const lines = [
    next && { key: 'event', lead: clock(next.time, locale, timeFormat), title: next.title, more: person.later },
    { key: 'overdue', lead: t(messages, 'module.tasks.overdue'), title: overdue[0], more: overdue.length - 1 },
    { key: 'due', lead: t(messages, 'module.tasks.due_today'), title: dueToday[0], more: dueToday.length - 1 },
  ].filter((line) => line?.title);
  const open = () => {
    handOff('today_member', member.user_id);
    setActiveView('dashboard');
  };
  return (
    <li>
      <button
        type="button"
        className="today-row family-row family-person"
        style={{ '--person-color': getMemberColor(member, index) }}
        onClick={open}
        aria-label={t(messages, 'family.open_day').replace('{name}', name)}
        aria-describedby={detailsId}
      >
        <MemberAvatar member={member} index={index} size={40} />
        <strong>{name}</strong>
        <span id={detailsId} className="family-person-details">
          <span className="family-person-day">
            {lines.map((line) => (
              <span key={line.key} className={`family-person-line ${line.key}`}>
                {line.lead && <em>{line.lead}</em>}
                <span>{line.title}</span>
                {line.more > 0 && <small>{t(messages, 'family.later').replace('{count}', line.more)}</small>}
              </span>
            ))}
            {!lines.length && dayKnown && t(messages, 'family.nothing_left')}
          </span>
          {person.points !== null && currency && (member.is_adult === false || person.points > 0) && (
            <span className="family-person-points">
              <CurrencyIcon icon={currency.icon} size={13} />
              {person.points} {currencyName(currency, messages)}
            </span>
          )}
          {goal && (
            <span className="family-person-goal">
              <span className="family-progress" aria-hidden="true">
                <span style={{ width: `${Math.round(goal.progress * 100)}%` }} />
              </span>
              <span>
                {goal.reached
                  ? t(messages, 'family.goal_reached').replace('{reward}', goal.name)
                  : t(messages, 'family.goal').replace('{count}', goal.cost - person.points).replace('{reward}', goal.name)}
              </span>
            </span>
          )}
        </span>
        <ChevronRight size={18} className="family-person-chevron" aria-hidden="true" />
      </button>
    </li>
  );
}

function BirthdayRow({ birthday, giftsKnown, ctx }) {
  const { messages, locale, canGift, setActiveView } = ctx;
  const when = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(birthday.daysUntil, 'day');
  const [year, month, day] = birthday.date.split('-').map(Number);
  const date = new Date(year, month - 1, day).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const add = giftsKnown && birthday.giftIdeas === 0;
  const GiftIcon = add ? Plus : Gift;
  const openGifts = () => {
    handOff('gifts_focus', { name: birthday.name, memberId: birthday.memberId, date: birthday.date, add });
    setActiveView('gifts');
  };
  const Row = canGift ? 'button' : 'div';
  return (
    <li>
      <Row className="today-row family-row family-birthday" {...(canGift && { type: 'button', onClick: openGifts })}>
        <span className="family-birthday-icon" aria-hidden="true"><Cake size={17} /></span>
        <strong>{birthday.name}</strong>
        <span className="family-birthday-date">{date}</span>
        <span className="family-birthday-when">{when}</span>
        {canGift && (
          <span className="family-birthday-gifts">
            <GiftIcon size={15} aria-hidden="true" />
            {!giftsKnown && t(messages, 'module.gifts.name')}
            {giftsKnown && (add ? t(messages, 'family.gift_add') : tc(messages, 'family.gift_ideas', birthday.giftIdeas))}
          </span>
        )}
      </Row>
    </li>
  );
}

// The family hub (Tribu 2.0, F1–F4): everyone's day at a glance, the
// birthdays ahead with their gift ideas and what happened lately.
export default function FamilyHub() {
  const {
    members = [], birthdays = [], activity = [], familyId, messages, lang, timeFormat, isChild, loadState = {},
    demoMode, setActiveView, loadMembers, loadBirthdays, loadActivity, hiddenAreas = NO_HIDDEN_AREAS,
  } = useApp();
  const tasks = useCurrentTasks();
  const rewards = useRewards();
  const now = useCurrentMinute();
  const locale = lang || 'en';
  const plan = useDayPlan(isoDate(now), 1);
  const [gifts, setGifts] = useState({ items: null, failed: false });
  const [giftAttempt, setGiftAttempt] = useState(0);
  // Rewards load again with the members; only their first answer is waited for.
  const [rewardsSeen, setRewardsSeen] = useState(false);
  if (!rewards.loading && !rewardsSeen) setRewardsSeen(true);
  const canGift = !hiddenAreas.includes('gifts');
  const withRewards = !hiddenAreas.includes('rewards');

  useEffect(() => {
    setGifts({ items: null, failed: false });
    if (!familyId || !canGift || demoMode) return undefined;
    let cancelled = false;
    apiGetGifts(familyId, { includeGifted: false }).catch(() => null).then((res) => {
      if (!cancelled) setGifts(res?.ok ? { items: res.data?.items || [], failed: false } : { items: null, failed: true });
    });
    return () => { cancelled = true; };
  }, [familyId, canGift, demoMode, giftAttempt]);

  const hub = useMemo(() => buildFamily({
    now,
    events: plan.events,
    tasks,
    members,
    balances: withRewards && rewards.currency ? rewards.balances : null,
    rewards: rewards.catalog || [],
    birthdays,
    gifts: gifts.items || [],
    isChild,
  }), [now, plan.events, tasks, members, withRewards, rewards.currency, rewards.balances, rewards.catalog, birthdays, gifts, isChild]);

  const ctx = { messages, locale, timeFormat, currency: rewards.currency, setActiveView, canGift };

  // One placeholder until the whole page can stay where it is.
  const loading = plan.loading || (withRewards && !rewardsSeen) || [loadState.members, loadState.birthdays].includes('loading');
  const dayFailed = plan.failed || loadState.members === 'failed';
  const retryDay = () => {
    if (plan.failed) plan.retry();
    if (loadState.members === 'failed') loadMembers();
  };
  const birthdaysFailed = loadState.birthdays === 'failed';
  const retryBirthdays = () => {
    if (birthdaysFailed) loadBirthdays();
    if (gifts.failed) setGiftAttempt((value) => value + 1);
  };

  return (
    <div className="family-hub">
      <header className="list-header family-hub-header">
        <h1>{t(messages, 'module.responsive.group_family')}</h1>
      </header>

      {loading ? <ListPlaceholder messages={messages} /> : (
        <>
          <section className="family-section" aria-labelledby="family-today-title">
            <div className="family-section-head">
              <h2 id="family-today-title" className="today-section-title">{t(messages, 'module.today.title')}</h2>
              <button type="button" className="family-link" onClick={() => setActiveView('tasks')}>
                {t(messages, 'family.tasks_all')}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
            {members.length > 0 && (
              <ul className="today-list">
                {members.map((member, index) => (
                  <Person key={member.user_id} member={member} index={index} person={hub.people[index]} dayKnown={!plan.failed} ctx={ctx} />
                ))}
              </ul>
            )}
            {dayFailed && <ListPlaceholder failed error="family.load_error" onRetry={retryDay} messages={messages} />}
          </section>

          <div className="family-columns">
            <section className="family-section" aria-labelledby="family-birthdays-title">
              <h2 id="family-birthdays-title" className="today-section-title">{t(messages, 'contacts_tab_birthdays')}</h2>
              {hub.birthdays.length > 0 && (
                <ul className="today-list">
                  {hub.birthdays.map((birthday) => (
                    <BirthdayRow key={`${birthday.name}-${birthday.date}`} birthday={birthday} giftsKnown={demoMode || gifts.items !== null} ctx={ctx} />
                  ))}
                </ul>
              )}
              {!hub.birthdays.length && !birthdaysFailed && <p className="family-empty">{t(messages, 'family.birthdays_empty')}</p>}
              {(birthdaysFailed || gifts.failed) && <ListPlaceholder failed error="family.load_error" onRetry={retryBirthdays} messages={messages} />}
            </section>

            <section className="family-section family-activity" aria-labelledby="family-activity-title">
              <div className="family-section-head">
                <h2 id="family-activity-title" className="today-section-title">{t(messages, 'module.dashboard.activity_title')}</h2>
                {activity.length > 0 && (
                  <button type="button" className="family-link" onClick={() => setActiveView('activity')}>
                    {t(messages, 'family.activity_all')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <HouseholdActivityFeed activity={activity} messages={messages} lang={lang} limit={5} dashboard bare loadStatus={loadState.activity} onRetry={() => loadActivity?.()} />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
