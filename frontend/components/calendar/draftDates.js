// Moves a draft to `date` (YYYY-MM-DD) and keeps its time of day and length.
// Whole days are counted in UTC on the ISO text: no clock changes, and the
// years 1 to 99, which pass by while a year is typed, stay what they are.
export function retargetCreateDraft(date, startsAt, endsAt) {
  if (!startsAt) return { startsAt: `${date}T09:00`, endsAt };
  const [startDay, startTime] = startsAt.split('T');
  const [endDay, endTime] = (endsAt || '').split('T');
  const movedEnd = () => new Date(Date.parse(endDay) + Date.parse(date) - Date.parse(startDay)).toISOString();
  return { startsAt: `${date}T${startTime}`, endsAt: endsAt && `${movedEnd().split('T')[0]}T${endTime}` };
}
