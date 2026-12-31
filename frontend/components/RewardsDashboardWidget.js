import { useApp } from '../contexts/AppContext';
import { useRewards } from '../hooks/useRewards';
import { CurrencyIcon } from '../lib/currency-icons';
import { t } from '../lib/i18n';
import { currencyName, familyGoalProgress, goalFor, openFamilyGoals, waitingForAdults } from '../lib/rewards';
import ListPlaceholder from './ListPlaceholder';
import { Progress } from './rewards/parts';
import MemberAvatar from './MemberAvatar';
import { DashboardCardHeading } from './DashboardDetails';

function RewardsCardShell({ messages, setActiveView, children, loading = false, waiting = 0 }) {
  return (
    <section className="bento-rewards rewards-widget-card" aria-busy={loading}>
      <DashboardCardHeading
        title={t(messages, 'module.rewards.name')}
        action={waiting ? t(messages, 'module.rewards.waiting_count').replace('{count}', waiting) : t(messages, 'module.rewards.view_all')}
        onClick={() => setActiveView('rewards')}
      />
      <div className="rewards-widget-body">{children}</div>
    </section>
  );
}

// The shared goal uses the family total, independent of the displayed members.
function FamilyGoalLine({ goal, messages }) {
  if (!goal) return null;
  const state = familyGoalProgress(goal);
  return (
    <div className="rewards-widget-family">
      <span className="rewards-widget-family-name">{goal.name}</span>
      <Progress label={goal.name} max={state.cost} now={state.progress} />
      <span className="rewards-widget-family-count">{t(messages, 'module.rewards.family_goal_count').replace('{progress}', state.progress).replace('{cost}', state.cost)}</span>
    </div>
  );
}

export default function RewardsDashboardWidget() {
  const { messages, isChild, members, setActiveView, demoMode } = useApp();
  const rw = useRewards();

  if (rw.failed) {
    return (
      <RewardsCardShell messages={messages} setActiveView={setActiveView}>
        <ListPlaceholder failed onRetry={rw.loadAll} messages={messages} />
      </RewardsCardShell>
    );
  }
  if (!rw.loading && !rw.currency && !demoMode) {
    return (
      <RewardsCardShell messages={messages} setActiveView={setActiveView}>
        <p className="rewards-widget-note">{t(messages, 'module.rewards.no_currency')}</p>
      </RewardsCardShell>
    );
  }
  if (rw.loading || !rw.currency) {
    return (
      <RewardsCardShell messages={messages} setActiveView={setActiveView} loading>
        <div className="rewards-widget-skeleton">
          <div className="skeleton skeleton-text rewards-widget-skeleton-line" />
          <div className="skeleton skeleton-text rewards-widget-skeleton-line short" />
        </div>
      </RewardsCardShell>
    );
  }

  const name = currencyName(rw.currency, messages);
  const familyGoal = openFamilyGoals(rw.catalog)[0];

  if (isChild) {
    const goal = rw.myBalance ? goalFor(rw.myBalance, rw.catalog, { fallback: true }) : null;
    return (
      <RewardsCardShell messages={messages} setActiveView={setActiveView}>
        {rw.myBalance && (
          <div className="rewards-widget-balance">
            <span className="rewards-widget-balance-value">
              <CurrencyIcon icon={rw.currency.icon} label={name} /> {rw.myBalance.balance}
            </span>
            <span className="rewards-widget-balance-label">{name}</span>
          </div>
        )}
        {goal && (
          <div className="rewards-widget-goal">
            <div className="rewards-widget-goal-copy">
              <span className="rewards-widget-goal-label">
                {goal.reached
                  ? t(messages, 'family.goal_reached').replace('{reward}', goal.reward.name)
                  : t(messages, 'module.rewards.progress_toward').replace('{name}', goal.reward.name)}
              </span>
              <span className="rewards-widget-goal-cost">
                {goal.cost} <CurrencyIcon icon={rw.currency.icon} label={name} />
              </span>
            </div>
            <Progress label={goal.reward.name} max={goal.cost} now={goal.points} />
          </div>
        )}
        <FamilyGoalLine goal={familyGoal} messages={messages} />
      </RewardsCardShell>
    );
  }

  const waiting = waitingForAdults(rw.transactions);
  // Children always; grown-ups once they collect or chose a wish.
  const people = rw.balances.filter((balance) => {
    const member = members.find((item) => item.user_id === balance.user_id);
    return member && (!member.is_adult || balance.balance > 0 || balance.goal_reward_id);
  });

  return (
    <RewardsCardShell messages={messages} setActiveView={setActiveView} waiting={waiting.count}>
      {!waiting.count && !people.length && !familyGoal && (
        <p className="rewards-widget-note">{t(messages, rw.transactions.length ? 'module.rewards.no_goal_yet' : 'module.rewards.history_empty')}</p>
      )}
      {people.length > 0 && (
        <ul className="rewards-child-list" aria-label={t(messages, 'module.rewards.family_title')}>
          {people.slice(0, 4).map((balance) => {
            const member = members.find((item) => item.user_id === balance.user_id);
            const goal = goalFor(balance, rw.catalog, { fallback: !member?.is_adult });
            return (
              <li key={balance.user_id} className="rewards-child-row">
                <span className="rewards-child-copy">
                  {member?.profile_image && <MemberAvatar member={member} size={28} />}
                  <span className="rewards-child-name">{balance.display_name}</span>
                  {goal && (
                    <span className="rewards-child-target">
                      {goal.reached
                        ? t(messages, 'family.goal_reached').replace('{reward}', goal.reward.name)
                        : goal.reward.name}
                    </span>
                  )}
                </span>
                <span className="rewards-stars">
                  <span>{balance.balance}</span>
                  {goal && !goal.reached && <span className="rewards-target-cost">/ {goal.cost}</span>}
                  <CurrencyIcon icon={rw.currency.icon} label={name} />
                </span>
                {goal && <Progress label={goal.reward.name} max={goal.cost} now={goal.points} />}
              </li>
            );
          })}
        </ul>
      )}
      <FamilyGoalLine goal={familyGoal} messages={messages} />
    </RewardsCardShell>
  );
}
