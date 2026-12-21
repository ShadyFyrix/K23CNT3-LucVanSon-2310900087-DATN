import type { StudentSessionItem } from './types';

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g,'d').replace(/[-_]/g,'');
export function matchesExam(query: string, fields: (string | undefined)[]) {
  const text = normalize(fields.join(' '));
  return normalize(query).trim().split(/\s+/).every(word => text.includes(word));
}

export function roomSchedule(items: StudentSessionItem[], remembered: string | null, now: number) {
  return items.filter(i => i.session.status !== 'CANCELLED').map(item => {
    const start = Date.parse(item.session.startTime);
    const isEnded = item.isEnded || ['SUBMITTED','COMPLETED','ABSENT'].includes(item.status) ||
      item.session.status === 'COMPLETED' || now >= Date.parse(item.session.endTime);
    const isUpcoming = !isEnded && start > now;
    const isGateOpen = !isEnded && (item.openEntryAt ? now >= Date.parse(item.openEntryAt) : item.isGateOpen !== false);
    const waiting = !isEnded && (item.id === remembered || item.status === 'CHECKED_IN');
    const rank = isEnded ? 4 : !isUpcoming ? 0 : waiting ? 1 : isGateOpen ? 2 : 3;
    return {...item, isEnded, isUpcoming, isGateOpen, waiting, rank, isHappening: !isUpcoming && !isEnded,
      countdownSeconds: Math.max(0, Math.ceil((start-now)/1000))};
  }).sort((a,b)=> a.rank-b.rank || (a.isEnded ? -1 : 1)*(Date.parse(a.session.startTime)-Date.parse(b.session.startTime)));
}
