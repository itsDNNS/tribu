import { useToast } from '../../contexts/ToastContext';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Cake, Check, ChevronRight, GraduationCap, Lightbulb } from 'lucide-react';
import { useRewards } from '../../hooks/useRewards';
import { useSwipeActions } from '../../hooks/useSwipeActions';
import { CurrencyIcon } from '../../lib/currency-icons';
import { currencyName, goalFor } from '../../lib/rewards';
import { nextSchoolDay } from '../../lib/schoolTimetable';
import { t } from '../../lib/i18n';
import { clock, dayLabel } from '../../lib/today/todayFormat';
import { SchoolLessonList } from '../display/StageCards';
import SwipeReveal, { swipeStyle } from '../SwipeReveal';

const CHEER_MS = 4000;

function Stars({ rw, messages, onOpen }) {
  if (rw.loading || !rw.currency || !rw.myBalance) return null;
  const balance = rw.myBalance.balance;
  // The wish they chose, else the cheapest one still out of reach.
  const found = goalFor(rw.myBalance, rw.catalog, { fallback: true });
  const goal = found ? { name: found.reward.name, cost: found.cost, reached: found.reached } : null;
  const name = currencyName(rw.currency, messages);
  return (
    <button type="button" className="kids-stars" onClick={onOpen}>
      <span className="kids-stars-icon" aria-hidden="true">
        <CurrencyIcon icon={rw.currency.icon} label={name} />
      </span>
      <span className="kids-stars-copy">
        <span className="kids-stars-count">
          <strong>{balance}</strong> {name}
        </span>
        {goal && (
          <>
            <span className="kids-stars-goal">
              {goal.reached
                ? t(messages, 'family.goal_reached').replace('{reward}', goal.name)
                : t(messages, 'family.goal').replace('{count}', goal.cost - balance).replace('{reward}', goal.name)}
            </span>
            <span
              className="kids-stars-bar"
              role="progressbar"
              aria-label={goal.name}
              aria-valuemin={0}
              aria-valuemax={goal.cost}
              aria-valuenow={Math.max(0, balance)}
            >
              <span style={{ width: `${Math.max(0, Math.min(100, (balance / goal.cost) * 100))}%` }} />
            </span>
          </>
        )}
      </span>
      <ChevronRight size={20} aria-hidden="true" />
    </button>
  );
}

function KidsRow({ item, task, timeLabel, ctx, onDone, children }) {
  const { messages, locale, timeFormat, canComplete, currencyName, currencyIcon } = ctx;
  const allowed = item.kind === 'task' && Boolean(task) && canComplete(task);
  // Swipe right to finish, as on the grown-ups' Today (N-4).
  const swipeable = allowed && !item.done;
  const { offset, handlers } = useSwipeActions({
    enabled: swipeable,
    onSwipeRight: swipeable ? () => onDone(task, false) : undefined,
  });
  const title = item.kind === 'birthday'
    ? t(messages, 'module.today.birthday').replace('{name}', item.title)
    : item.title;
  const reward = Number(task?.token_reward_amount) || 0;
  const time = timeLabel
    || (item.time ? clock(item.time, locale, timeFormat) : item.kind === 'event' ? t(messages, 'module.capture.all_day') : '');
  if (item.kind === 'task') {
    const row = (
      <div className={`kids-row kids-row-task${item.done ? ' done' : ''}${swipeable ? ' swipe-slide' : ''}`} style={swipeStyle(offset)} {...(swipeable ? handlers : {})}>
        <button
          type="button"
          role="checkbox"
          aria-checked={item.done}
          className="kids-check"
          aria-label={t(messages, 'aria.mark_task').replace('{title}', item.title)}
          disabled={!allowed}
          onClick={() => allowed && onDone(task, item.done)}
        >
          {item.done && <Check size={20} aria-hidden="true" />}
        </button>
        <span className="kids-row-copy">
          <span className="kids-row-title">{title}</span>
          {time && <span className="kids-row-time">{time}</span>}
        </span>
        {reward > 0 && !item.done && (
          <span className="kids-row-reward" aria-label={`+${reward} ${currencyName || ''}`.trim()}>
            +{reward}
            {currencyIcon && <CurrencyIcon icon={currencyIcon} />}
          </span>
        )}
      </div>
    );
    if (!swipeable) return <li>{row}{children}</li>;
    return (
      <li className="swipe-shell">
        <SwipeReveal offset={offset} right={{ icon: <Check size={18} />, label: t(messages, 'module.tasks.done'), tone: 'success' }} />
        {row}
        {children}
      </li>
    );
  }
  return (
    <li className={`kids-row kids-row-${item.kind}`}>
      <span className="kids-row-mark" aria-hidden="true">
        {item.kind === 'birthday' ? <Cake size={20} /> : <span className="kids-row-dot" />}
      </span>
      <span className="kids-row-copy">
        <span className="kids-row-title">{title}</span>
        {time && <span className="kids-row-time">{time}</span>}
      </span>
    </li>
  );
}

// Today for children (Tribu 2.0, F5): only their own day, larger, their
// stars and a way to suggest something. Ticking off cheers them on.
export default function KidsToday({
  day, placeholder, tasksById, toggleTask, canComplete, name, now, locale, timeFormat, messages,
  showRewards, schoolPlans = [], onOpenRewards, onSuggest,
}) {
  const { setInlineTarget, toasts } = useToast();
  const [lastTask, setLastTask] = useState(null);
  const [cheer, setCheer] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rw = useRewards();
  const starsName = currencyName(rw.currency, messages);

  const onDone = (task, done) => {
    setLastTask(done ? null : task.id);
    toggleTask(task);
    if (done) return;
    navigator.vibrate?.(15);
    clearTimeout(timer.current);
    const reward = Number(task.token_reward_amount) || 0;
    setCheer({
      id: task.id,
      reward,
      pending: Boolean(task.token_require_confirmation),
    });
    timer.current = setTimeout(() => setCheer(null), CHEER_MS);
  };
  const ctx = { messages, locale, timeFormat, canComplete, currencyName: starsName, currencyIcon: rw.currency?.icon };
  const today = day.today.filter((item) => item.kind !== 'meal');
  const schoolDay = useMemo(() => nextSchoolDay(schoolPlans, now), [schoolPlans, now]);
  const schoolLabel = schoolDay && t(
    messages,
    ['display.stage.school_today', 'display.stage.school_tomorrow'][schoolDay.offset] || 'module.school_timetables.grid_label',
  );
  const schoolDate = schoolDay?.date.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const earned = cheer?.reward > 0
    ? t(messages, cheer.pending ? 'module.kids.earned_pending' : 'module.kids.earned')
      .replace('{amount}', cheer.reward)
      .replace('{currency}', starsName)
    : '';

  const feedback = tasksById.get(lastTask)?.status === 'done' && (
    <>
      {cheer && <p className="kids-cheer" role="status">
        <strong>{t(messages, 'module.kids.cheer')}</strong>
        {earned && <span>{earned}</span>}
      </p>}
      {toasts.some((toast) => toast.key === 'task.done') && <div className="kids-feedback" ref={setInlineTarget} />}
    </>
  );

  return (
    <div className="today-page kids-today">
      <header className="today-head">
        <div>
          <h1>{t(messages, 'module.kids.hello').replace('{name}', name)}</h1>
          <p>{now.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
      </header>

      <div className="kids-main">
        {showRewards && <Stars rw={rw} messages={messages} onOpen={onOpenRewards} />}

        <section className="kids-day" aria-labelledby="kids-day-title" hidden={!placeholder && today.length === 0 && schoolDay?.offset === 0}>
          <h2 id="kids-day-title" className="today-section-title">{t(messages, 'module.kids.your_day')}</h2>
          {placeholder}
          {today.length > 0 ? (
            <ol className="kids-list">
              {today.map((item) => (
                <KidsRow
                  key={`${item.kind}-${item.id ?? item.title}-${item.time ?? ''}`}
                  item={item}
                  task={item.kind === 'task' ? tasksById.get(item.id) : null}
                  ctx={ctx}
                  onDone={onDone}
                >
                  {item.kind === 'task' && item.id === lastTask && feedback}
                </KidsRow>
              ))}
            </ol>
          ) : !placeholder && (
            <p className="kids-empty">{t(messages, 'module.kids.empty')}</p>
          )}
        </section>

        {/* Tasks due before today leave both lists on completion. */}
        {!today.some((item) => item.kind === 'task' && item.id === lastTask) && feedback}

        {schoolDay && (
          <section className="kids-day kids-school" aria-labelledby="kids-school-title">
            <h2 id="kids-school-title" className="today-section-title">
              <GraduationCap size={16} aria-hidden="true" />
              <span>{`${schoolLabel} · ${schoolDate}`}</span>
            </h2>
            <SchoolLessonList
              lessons={schoolDay.lessons}
              locale={locale}
              timeFormat={timeFormat}
              now={schoolDay.offset === 0 ? now : null}
              className="kids-list kids-school-lessons"
            />
          </section>
        )}

        {day.overdue.length > 0 && (
          <section className="kids-day" aria-labelledby="kids-overdue-title">
            <h2 id="kids-overdue-title" className="today-section-title">{t(messages, 'module.kids.still_to_do')}</h2>
            <ol className="kids-list">
              {day.overdue.map((item) => {
                const label = dayLabel(item.date, locale);
                return (
                  <KidsRow
                    key={`overdue-${item.id}`}
                    item={{ ...item, time: null }}
                    task={tasksById.get(item.id)}
                    timeLabel={`${label.weekday} ${label.date}`}
                    ctx={ctx}
                    onDone={onDone}
                  />
                );
              })}
            </ol>
          </section>
        )}

        {typeof onSuggest === 'function' && (
          <button type="button" className="kids-suggest" onClick={onSuggest}>
            <Lightbulb size={20} aria-hidden="true" />
            {t(messages, 'module.capture.suggest_title')}
          </button>
        )}
      </div>
    </div>
  );
}
