import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../store/useAuthStore';
import { apiClient } from '../../api/apiClient';
import { roomSchedule } from './roomSchedule';
import type { StudentSessionItem } from './types';

export function RoomReminder() {
  const { pathname } = useLocation();
  const userId = useAuthStore(s => s.isAuthenticated && s.hasRole('student') ? s.user?._id : undefined);
  if (!userId || /^\/(exam\/take|take-exam|quiz-arena|login)(\/|$)/.test(pathname)) return null;
  return <Reminder key={userId} userId={userId}/>;
}

function Reminder({userId}: {userId:string}) {
  const [items,setItems] = useState<StudentSessionItem[]>([]);
  const [now,setNow] = useState(Date.now);
  useEffect(()=>{
    const controller = new AbortController();
    let offset = 0;
    let pending = false;
    const load = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const {data} = await apiClient.get('/exams/student-schedule',{signal:controller.signal});
        if (!controller.signal.aborted && data.success) {
          offset = data.serverTime ? Date.parse(data.serverTime)-Date.now() : 0;
          setNow(Date.now()+offset);
          setItems(data.sessions);
        }
      } catch {
        if (!controller.signal.aborted) setItems([]);
      } finally { pending = false; }
    };
    load();
    const timer = setInterval(load,30000);
    const tick = setInterval(()=>setNow(Date.now()+offset),1000);
    document.addEventListener('visibilitychange',load);
    return ()=> {
      controller.abort();
      clearInterval(timer);
      clearInterval(tick);
      document.removeEventListener('visibilitychange',load);
    };
  },[]);
  const room = roomSchedule(items,sessionStorage.getItem('waiting-room:'+userId),now)
    .find(s=>!s.isEnded && s.status !== 'SUSPENDED' && (s.waiting || s.isHappening || (s.isGateOpen && s.openEntryAt)));
  if (!room) return null;
  return <Link to={'/take-exam/'+room.id} className="fixed z-40 bottom-4 left-4 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-[var(--color-rule)] border-l-4 border-l-[var(--color-electric)] bg-[var(--color-paper-2)] text-[var(--color-ink)] shadow-lg p-4 text-sm">
    <span className="block font-semibold text-[var(--color-electric)]">{room.isHappening ? 'Đang trong giờ thi' : room.waiting ? 'Đang chờ phát đề' : 'Phòng chờ đã mở'}</span>
    <strong className="block my-1">{room.session.subjectName || room.session.title}</strong>
    <span className="block text-xs">{room.session.roomName} · {new Date(room.session.startTime).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'})}</span>
    <span className="block text-xs mt-1">{room.session.code} · Bàn H{room.seatRow}-C{room.seatCol}</span>
    <span className="block mt-2 font-bold">{room.waiting ? 'Quay lại phòng thi' : 'Vào phòng thi'} →</span>
  </Link>;
}
