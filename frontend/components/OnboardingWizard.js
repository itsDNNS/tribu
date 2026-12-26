import { useEffect, useRef, useState } from 'react';
import { Users, CalendarDays, ShoppingCart, CheckSquare, Bell, CheckCircle, Camera } from 'lucide-react';
import LanguagePicker from './LanguagePicker';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';
import { COLOR_PALETTE, colorName } from '../lib/member-colors';
import * as api from '../lib/api';

const STEPS = ['welcome', 'profile', 'tour', 'done'];

const TOUR_FEATURES = [
  { icon: CalendarDays, titleKey: 'onboarding.tour_calendar', descKey: 'onboarding.tour_calendar_desc' },
  { icon: ShoppingCart, titleKey: 'onboarding.tour_shopping', descKey: 'onboarding.tour_shopping_desc' },
  { icon: CheckSquare, titleKey: 'onboarding.tour_tasks', descKey: 'onboarding.tour_tasks_desc' },
  { icon: Bell, titleKey: 'onboarding.tour_notifications', descKey: 'onboarding.tour_notifications_desc' },
];

const TOUR_START = 2;
const TOUR_END = TOUR_START + TOUR_FEATURES.length - 1;
const LAST_STEP = TOUR_END + 1;

export default function OnboardingWizard() {
  const {
    messages, me, setMe, families, familyId, members,
    lang, profileImage, setProfileImage,
    loadBirthdays, loadDashboard,
  } = useApp();

  const [step, setCurrentStep] = useState(0);
  const [selectedColor, setSelectedColor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [birthdayMonth, setBirthdayMonth] = useState('');
  const [birthdayDay, setBirthdayDay] = useState('');
  const [birthdaySaved, setBirthdaySaved] = useState(false);
  const touchStart = useRef(null);
  const fileInputRef = useRef(null);
  const cardRef = useRef(null);
  const prevPhase = useRef(0);

  const maxDay = birthdayMonth ? new Date(2000, Number(birthdayMonth), 0).getDate() : 31;

  const phase = step < TOUR_START ? step : step <= TOUR_END ? 2 : 3;
  const currentStep = STEPS[phase];
  const tourIndex = step - TOUR_START;
  const currentFamily = families.find((f) => String(f.family_id) === String(familyId));
  const welcome = t(messages, 'onboarding.welcome_title').replace('{family}', currentFamily?.family_name || 'Tribu');

  useEffect(() => {
    if (prevPhase.current !== phase) {
      prevPhase.current = phase;
      cardRef.current?.querySelector('h2[tabindex="-1"]')?.focus();
    }
  }, [phase]);

  // Colors already taken by other members
  const takenColors = new Set(
    members.filter((m) => m.user_id !== me?.user_id && m.color).map((m) => m.color)
  );

  const setStep = (next) => {
    setFailed(false);
    setCurrentStep(next);
  };
  const stepBy = (delta) => setStep((s) => Math.max(0, Math.min(LAST_STEP, s + delta)));

  const handleNext = async () => {
    if (currentStep === 'profile') {
      setSaving(true);
      if (selectedColor) {
        const { ok } = await api.apiSetMemberColor(familyId, selectedColor);
        if (!ok) { setSaving(false); return; }
      }
      if (birthdayMonth && birthdayDay && familyId && !birthdaySaved) {
        const day = Math.min(Number(birthdayDay), maxDay);
        const { ok } = await api.apiAddBirthday({
          family_id: Number(familyId),
          person_name: me?.display_name || '',
          month: Number(birthdayMonth),
          day,
        });
        if (ok) setBirthdaySaved(true);
      }
      setSaving(false);
    }
    stepBy(1);
  };

  const complete = async (reload) => {
    setSaving(true);
    setFailed(false);
    const { ok } = await api.apiCompleteOnboarding().catch(() => ({ ok: false }));
    if (!ok) {
      setFailed(true);
      setSaving(false);
      return;
    }
    if (reload && familyId) {
      await Promise.allSettled([loadBirthdays(familyId), loadDashboard(familyId)]);
    }
    setMe((prev) => ({ ...prev, has_completed_onboarding: true }));
    setSaving(false);
  };

  const onProfileImage = (e) => {
    const file = e.target.files?.[0];
    if (!file || file.size > 5 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const value = String(reader.result || '');
      const { ok } = await api.apiUpdateProfileImage(value);
      if (ok) setProfileImage(value);
    };
    reader.readAsDataURL(file);
  };

  const onTouchEnd = (e) => {
    if (saving || !touchStart.current) return;
    const dx = touchStart.current.x - e.changedTouches[0].clientX;
    const dy = touchStart.current.y - e.changedTouches[0].clientY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      setStep((s) => Math.max(TOUR_START, Math.min(TOUR_END, s + (dx > 0 ? 1 : -1))));
    }
    touchStart.current = null;
  };

  return (
    <div className="auth-page">
      <LanguagePicker />
      <div className="auth-container">
        <div className="auth-brand">
          <div className="auth-logo">
            <Users size={32} color="white" aria-hidden="true" />
          </div>
          <h1>Tribu</h1>
        </div>

        <div ref={cardRef} className="auth-card glass glow-purple">
          <div
            className="setup-steps"
            role="progressbar"
            aria-label={welcome}
            aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={phase + 1}
            aria-valuetext={`${phase + 1} / ${STEPS.length}`}
          >
            {STEPS.map((name, i) => (
              <div key={name} className={`setup-dot${i === phase ? ' active' : ''}${i < phase ? ' done' : ''}`} />
            ))}
          </div>

          {currentStep === 'welcome' && (
            <div style={{ textAlign: 'center' }}>
              <h2 tabIndex={-1} style={{ margin: '0 0 8px', fontSize: '1.3rem' }}>
                {welcome}
              </h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: 24 }}>
                {t(messages, 'onboarding.welcome_subtitle')}
              </p>
              <button type="button" className="btn-primary" style={{ width: '100%' }} onClick={() => stepBy(1)} disabled={saving}>
                {t(messages, 'onboarding.get_started')}
              </button>
            </div>
          )}

          {currentStep === 'profile' && (
            <div>
              <h2 tabIndex={-1} style={{ textAlign: 'center', margin: '0 0 16px', fontSize: '1.2rem' }}>
                {t(messages, 'onboarding.profile_title')}
              </h2>

              {/* Profile image */}
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
                <div
                  className="onboarding-avatar-wrapper"
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
                  role="button"
                  tabIndex={0}
                  aria-label={t(messages, 'onboarding.upload_photo')}
                >
                  {profileImage ? (
                    <img src={profileImage} alt="" className="onboarding-avatar-img" />
                  ) : (
                    <div className="onboarding-avatar-placeholder">
                      {(me?.display_name || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="onboarding-avatar-overlay">
                    <Camera size={18} />
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={onProfileImage}
                    style={{ display: 'none' }}
                  />
                </div>
              </div>
              <p style={{ textAlign: 'center', fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 16 }}>
                {t(messages, 'onboarding.upload_photo')}
              </p>

              <div className="form-field" style={{ marginBottom: 16 }}>
                <label htmlFor="onboarding-name">{t(messages, 'your_name')}</label>
                <input
                  id="onboarding-name"
                  className="form-input"
                  type="text"
                  value={me?.display_name || ''}
                  disabled
                />
              </div>
              <div className="form-field" style={{ marginBottom: 20 }}>
                <label id="onboarding-color-label">{t(messages, 'onboarding.choose_color')}</label>
                <div className="onboarding-color-picker" role="group" aria-labelledby="onboarding-color-label">
                  {COLOR_PALETTE.map((color) => {
                    const taken = takenColors.has(color);
                    return (
                      <button
                        key={color}
                        type="button"
                        className={`onboarding-color-chip${selectedColor === color ? ' active' : ''}${taken ? ' taken' : ''}`}
                        style={{ background: color }}
                        onClick={() => !taken && setSelectedColor(color)}
                        disabled={taken}
                        aria-label={colorName(color, messages)}
                        aria-pressed={selectedColor === color}
                        title={taken ? t(messages, 'color_taken_by').replace('{name}', members.find((m) => m.color === color)?.display_name || '') : colorName(color, messages)}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="form-field" style={{ marginBottom: 20 }}>
                <label id="onboarding-birthday-label">{t(messages, 'onboarding.your_birthday')}</label>
                <div style={{ display: 'flex', gap: 8 }} role="group" aria-labelledby="onboarding-birthday-label">
                  <select
                    aria-label={t(messages, 'month')}
                    className="form-input"
                    value={birthdayMonth}
                    onChange={(e) => setBirthdayMonth(e.target.value)}
                    style={{ flex: 1 }}
                  >
                    <option value="">{t(messages, 'month')}</option>
                    {Array.from({ length: 12 }, (_, i) => (
                      <option key={i + 1} value={i + 1}>{new Date(2000, i).toLocaleString(lang, { month: 'long' })}</option>
                    ))}
                  </select>
                  <select
                    aria-label={t(messages, 'day')}
                    className="form-input"
                    value={Number(birthdayDay) > maxDay ? '' : birthdayDay}
                    onChange={(e) => setBirthdayDay(e.target.value)}
                    style={{ width: 80 }}
                  >
                    <option value="">{t(messages, 'day')}</option>
                    {Array.from({ length: maxDay }, (_, i) => (
                      <option key={i + 1} value={i + 1}>{i + 1}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {currentStep === 'tour' && (
            <div>
              <div
                className="onboarding-tour-carousel"
                aria-live="polite"
                onTouchStart={(e) => { touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
                onTouchEnd={onTouchEnd}
              >
                <div
                  className="onboarding-tour-track"
                  style={{ transform: `translateX(-${tourIndex * 100}%)` }}
                >
                  {TOUR_FEATURES.map((feat, i) => (
                    <div key={feat.titleKey} className="onboarding-tour-slide" aria-hidden={i !== tourIndex}>
                      <div className="onboarding-feature-icon" style={{ width: 56, height: 56, margin: '0 auto 12px' }}>
                        <feat.icon size={28} aria-hidden="true" />
                      </div>
                      <h2 tabIndex={i === tourIndex ? -1 : undefined} style={{ fontWeight: 600, fontSize: '1.05rem', margin: '0 0 4px' }}>
                        {t(messages, feat.titleKey)}
                      </h2>
                      <div style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>{t(messages, feat.descKey)}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="onboarding-tour-dots" style={{ display: 'flex', justifyContent: 'center', gap: 6, margin: '12px 0 20px' }}>
                {TOUR_FEATURES.map((feat, i) => (
                  <button
                    key={feat.titleKey}
                    type="button"
                    className={`onboarding-tour-dot${i === tourIndex ? ' active' : ''}`}
                    onClick={() => setStep(TOUR_START + i)}
                    disabled={saving}
                    aria-label={`${i + 1} / ${TOUR_FEATURES.length}`}
                    aria-current={i === tourIndex ? 'step' : undefined}
                  />
                ))}
              </div>
            </div>
          )}

          {(currentStep === 'profile' || currentStep === 'tour') && (
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => stepBy(-1)} disabled={saving}>
                {t(messages, 'onboarding.back')}
              </button>
              <button type="button" className="btn-primary" style={{ flex: 1 }} onClick={handleNext} disabled={saving}>
                {t(messages, 'onboarding.next')}
              </button>
            </div>
          )}

          {currentStep !== 'done' && (
            <button type="button" className="btn-link" style={{ width: '100%', marginTop: 8 }} onClick={() => complete(false)} disabled={saving}>
              {t(messages, 'onboarding.skip')}
            </button>
          )}

          {currentStep === 'done' && (
            <div style={{ textAlign: 'center' }}>
              <CheckCircle aria-hidden="true" size={48} style={{ color: 'var(--success)', marginBottom: 12 }} />
              <h2 tabIndex={-1} style={{ margin: '0 0 8px', fontSize: '1.3rem' }}>{t(messages, 'onboarding.done_title')}</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: 24 }}>
                {t(messages, 'onboarding.done_subtitle')}
              </p>
              <button type="button" className="btn-primary" style={{ width: '100%' }} onClick={() => complete(true)} disabled={saving}>
                {t(messages, 'onboarding.go_to_dashboard')}
              </button>
            </div>
          )}
          {failed && <p role="alert" style={{ color: 'var(--danger)' }}>{t(messages, 'toast.error')}</p>}
        </div>
      </div>
    </div>
  );
}
