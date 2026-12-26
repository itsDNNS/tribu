import { t } from './i18n';

export const COLOR_PALETTE = [
  '#7c3aed', '#f43f5e', '#06b6d4',
  '#f59e0b', '#10b981', '#ec4899',
  '#3b82f6', '#ef4444', '#8b5cf6',
  '#14b8a6', '#f97316', '#6366f1',
];

// Spoken names for the member palette and the calendar event colours (EventEditor).
const COLOR_NAMES = {
  '#7c3aed': 'violet', '#f43f5e': 'rose', '#06b6d4': 'cyan',
  '#f59e0b': 'amber', '#10b981': 'green', '#ec4899': 'pink',
  '#3b82f6': 'blue', '#ef4444': 'red', '#8b5cf6': 'lavender',
  '#14b8a6': 'teal', '#f97316': 'orange', '#6366f1': 'indigo',
  '#79529e': 'purple', '#759c5d': 'green', '#d8a245': 'yellow',
  '#71a4dc': 'blue', '#b98aa1': 'pink', '#d67e70': 'coral',
};

export function colorName(color, messages) {
  const name = COLOR_NAMES[String(color).toLowerCase()];
  return name ? t(messages, `color.${name}`) : color;
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function chosenColor(member) {
  const color = typeof member?.color === 'string' ? member.color.trim() : '';
  return HEX_COLOR.test(color) ? color : null;
}

function memberSlot(member, index) {
  const name = typeof member?.display_name === 'string' ? member.display_name.trim().toLowerCase() : '';
  if (!name) return (index >>> 0) % 8;
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619);
  return (hash >>> 0) % 8;
}

export function getMemberColor(member, index = 0) {
  return chosenColor(member) || `var(--member-${memberSlot(member, index) + 1})`;
}

// White or black initials, whichever stands out more: at least 4.5:1 on any colour.
export function getMemberInk(member, index = 0) {
  const color = chosenColor(member);
  if (!color) return memberSlot(member, index) === 0 ? '#ffffff' : '#000000';
  const hex = color.length === 4 ? color.slice(1).replace(/./g, '$&$&') : color.slice(1);
  const [red, green, blue] = [0, 2, 4].map((at) => {
    const share = parseInt(hex.slice(at, at + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179 ? '#000000' : '#ffffff';
}
