import { useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { matchesExam } from './roomSchedule';

type Session = {
  _id: string; code: string; title: string; status: string; startTime: string; endTime: string;
  room?: { name: string; code: string }; subject?: { name: string; courseCode: string };
};

const states = ['Đang thi', 'Đang tiếp nhận', 'Sắp thi', 'Đã kết thúc', 'Đã hủy'];
function rank(s: Session) {
  if (s.status === 'CANCELLED') return 4;
  if (s.status === 'COMPLETED') return 3;
  if (s.status === 'IN_PROGRESS') return 0;
  if (s.status === 'CHECKING_IN') return 1;
  return Date.parse(s.endTime) <= Date.now() ? 3 : 2;
}

export function SessionPicker({ sessions, current, refresh }: {
  sessions: Session[]; current: Session; refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const rows = sessions.map(s => ({
    s, state: rank(s), date: new Date(s.startTime).toLocaleDateString('vi-VN'),
    time: [s.startTime, s.endTime].map(t => new Date(t).toLocaleTimeString('vi-VN', { hour:'2-digit', minute:'2-digit' })).join(' – ')
  })).filter(({s,state,date,time}) => (!filter || filter === states[state]) &&
    matchesExam(query, [s.code,s.title,s.subject?.name,s.subject?.courseCode,s.room?.name,s.room?.code,date,time]))
    .sort((a,b) => a.state-b.state || (a.state >= 3 ? -1 : 1)*(Date.parse(a.s.startTime)-Date.parse(b.s.startTime)));
  return <>
    <button type="button" className="flex items-center gap-2 text-xs font-semibold cursor-pointer text-left"
      onClick={() => { setQuery(''); setFilter(''); dialog.current?.showModal(); refresh(); }}>
      <Search size={15}/> Tìm ca thi · {current?.room?.code || 'Chưa xếp phòng'} · {current?.code}
    </button>
    <dialog ref={dialog} aria-label="Tìm ca thi" className="m-auto w-[min(94vw,680px)] rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink)] p-5 backdrop:bg-black/45">
      <div className="flex items-center justify-between mb-4">
        <strong>Chọn ca giám sát · {rows.length} ca</strong>
        <button type="button" aria-label="Đóng" onClick={() => dialog.current?.close()}><X size={20}/></button>
      </div>
      <div className="flex flex-wrap gap-2 mb-3 text-sm">
        <input autoFocus type="search" aria-label="Tìm ca thi" className="min-w-0 flex-1 basis-60 rounded-lg border border-[var(--color-rule)] px-3 py-2" placeholder="Môn, phòng, mã ca, ngày hoặc giờ…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="Trạng thái ca" className="rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper-2)] px-2 py-2" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="">Mọi trạng thái</option>{states.map(label=><option key={label}>{label}</option>)}
        </select>
      </div>
      <div className="max-h-[55vh] overflow-y-auto divide-y divide-[var(--color-rule)]">
        {!rows.length && <p className="p-4 text-sm">Không tìm thấy ca phù hợp.</p>}
        {rows.map(({s,state,date,time}) => <button type="button" key={s._id} aria-current={s._id===current?._id}
          className="block w-full text-left p-3 rounded-lg hover:bg-[var(--color-paper)] aria-current:bg-[var(--color-paper)] cursor-pointer"
          onClick={()=>{dialog.current?.close(); navigate('/live-proctor/'+s._id)}}>
          <span className="flex flex-wrap justify-between gap-2 text-sm font-bold">
            {s.subject?.name || s.title}
            <span className={state<2?'text-emerald-600':'text-[var(--color-muted)]'}>{states[state]}</span>
          </span>
          <span className="block text-sm my-1">{date} · {time} · {s.room?.code || s.room?.name || 'Chưa xếp phòng'}</span>
          <span className="text-xs text-[var(--color-muted)]">{s.code}{s._id===current?._id && ' · Đang xem'}</span>
        </button>)}
      </div>
    </dialog>
  </>;
}
