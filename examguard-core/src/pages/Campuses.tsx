import React, { useState, useEffect } from 'react';
import {
  Building2, MapPin, Phone, Plus,
  DoorOpen, Users, Loader2, ChevronRight,
  Shield,
  Sliders,
  Camera
} from 'lucide-react';
import { apiClient } from '../api/apiClient';
import { Modal } from '../components/Modal';
import { RoomLayoutConfigModal } from '../components/RoomLayoutConfigModal';
import { toast } from 'react-hot-toast';
import { AceternityPageBanner } from '../components/ui/aceternity-examguard';

const ROOM_TYPE_LABELS: Record<string, string> = {
  LAB_PC: 'Phòng máy thực hành',
  Lab: 'Phòng máy thực hành',
  BYOD_LAPTOP: 'Phòng thi Laptop (BYOD)',
  Theory: 'Phòng thi Laptop (BYOD)',
  ONLINE_QUIZ: 'Hội trường / Trắc nghiệm',
  Meeting: 'Hội trường / Trắc nghiệm',
  ONLINE_EXAM: 'Thi trực tuyến',
  ONLINE: 'Thi trực tuyến',
};

export default function Campuses() {
  const [campuses, setCampuses] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCampus, setActiveCampus] = useState<any>(null); // Cơ sở đang được chọn để xem phòng
  const [isCampusModalOpen, setIsCampusModalOpen] = useState(false);
  const [isRoomModalOpen, setIsRoomModalOpen] = useState(false);
  const [configuringRoom, setConfiguringRoom] = useState<any>(null);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [resC, resR] = await Promise.all([
        apiClient.get('/campuses'),
        apiClient.get('/rooms')
      ]);
      setCampuses(resC.data.data || []);
      setRooms(resR.data.data || []);
      if (resC.data.data?.length > 0 && !activeCampus) {
        setActiveCampus(resC.data.data[0]);
      }
    } catch (error) {
      toast.error("Lỗi tải dữ liệu cơ sở");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  // 1. Hàm xử lý Lưu Cơ sở (Campus)
  const handleSaveCampus = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data: Record<string, any> = Object.fromEntries(formData);
    if (String(data.manager || '').trim() === '') {
      delete data.manager;
    }

    try {
      const res = await apiClient.post('/campuses', data);
      if (res.data.success) {
        toast.success("Thêm cơ sở mới thành công");
        setIsCampusModalOpen(false);
        fetchData(); // Tải lại danh sách
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Lỗi khi lưu cơ sở");
    }
  };

  // 2. Hàm xử lý Lưu Phòng học (Room)
  const handleSaveRoom = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const rawData = Object.fromEntries(formData);

    const rows = Number(rawData.rows) || 5;
    const cols = Number(rawData.cols) || 8;
    const capacity = Number(rawData.capacity) || (rows * cols);
    const code = (rawData.code as string || (rawData.name as string).replace(/\s+/g, '')).toUpperCase();

    const payload = {
      ...rawData,
      code,
      campus: activeCampus._id, // Gán ID cơ sở hiện tại
      rows,
      cols,
      capacity
    };

    try {
      const res = await apiClient.post('/rooms', payload);
      if (res.data.success) {
        toast.success(`Đã thêm phòng "${code}" vào ${activeCampus.name}`);
        setIsRoomModalOpen(false);
        fetchData();
      }
    } catch (error: any) {
      toast.error(error.response?.data?.message || "Lỗi khi lưu phòng học");
    }
  };

  // 3. Load danh sách nhân viên để chọn Manager (Bổ sung thêm state users)
  const [staff, setStaff] = useState<any[]>([]);
  useEffect(() => {
    apiClient.get('/users').then(res => setStaff(res.data.data || []));
  }, []);

  const campusRooms = rooms.filter(r => {
    if (!activeCampus) return false;
    const campusId = (activeCampus._id || activeCampus.id)?.toString();
    const roomCampusId = (r.campus?._id || r.campus)?.toString();
    return roomCampusId === campusId;
  });

  return (
    <div className="space-y-6 w-full max-w-[1600px] mx-auto pb-12 font-sans">
      <AceternityPageBanner
        title="Cơ sở &"
        highlight="Phòng thi"
        description="Quản lý phòng máy và sơ đồ bố trí chỗ ngồi 3D."
        icon={<Building2 className="w-3.5 h-3.5 text-[var(--color-azure)]" />}
        actions={
          <button
            type="button"
            onClick={() => setIsCampusModalOpen(true)}
            className="eg-btn-gradient text-white px-6 py-2.5 rounded-full font-bold flex items-center justify-center gap-2 transition-all shadow-md text-xs uppercase tracking-wider cursor-pointer active:scale-95"
          >
            <Building2 className="w-4 h-4 stroke-[2.5]" /> Thêm cơ sở
          </button>
        }
      />

      {loading ? (
        <div className="flex justify-center p-20"><Loader2 className="animate-spin text-teal-500 w-10 h-10" /></div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

          {/* CỘT TRÁI: DANH SÁCH CƠ SỞ (CYBER GLASS BENTO) */}
          <div className="lg:col-span-4 space-y-4">
            <h2 className="text-xs font-mono font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest px-2">Danh sách chi nhánh</h2>
            <div className="space-y-3">
              {campuses.length === 0 ? (
                <div className="p-8 rounded-2xl border border-dashed border-[var(--color-rule)] bg-[var(--color-paper-2)] text-center space-y-2">
                  <Building2 className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có cơ sở đào tạo nào được tạo.</p>
                </div>
              ) : (
                campuses.map((campus) => (
                  <button
                    key={campus._id}
                    type="button"
                    aria-pressed={activeCampus?._id === campus._id}
                    onClick={() => setActiveCampus(campus)}
                    className={cn(
                      "w-full text-left p-5 rounded-2xl border transition-all cursor-pointer group relative overflow-hidden",
                      activeCampus?._id === campus._id
                        ? "bg-[var(--color-electric)]/10 border-[var(--color-azure)]/60 shadow-sm ring-1 ring-[var(--color-azure)]/40"
                        : "bg-white/95 dark:bg-[var(--color-paper-2)] border-slate-200 dark:border-white/10 hover:border-[var(--color-azure)]/40 shadow-sm"
                    )}
                  >
                    <div className="flex items-start gap-4">
                      <div className={cn(
                        "w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 transition-colors shadow-md border",
                        activeCampus?._id === campus._id
                          ? "bg-gradient-to-tr from-[var(--color-royal)] to-[var(--color-electric)] text-white border-[var(--color-azure)]/40 shadow-md"
                          : "bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400 group-hover:text-[var(--color-azure)]"
                      )}>
                        <Building2 className="w-6 h-6" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-slate-900 dark:text-white truncate text-base">{campus.name}</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-1 truncate">
                          <MapPin className="w-3.5 h-3.5 text-[var(--color-azure)] shrink-0" /> {campus.address}
                        </p>
                      </div>
                      <ChevronRight className={cn("w-5 h-5 self-center transition-transform shrink-0", activeCampus?._id === campus._id ? "text-[var(--color-azure)] translate-x-1" : "text-slate-400 dark:text-slate-600")} />
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* CỘT PHẢI: CHI TIẾT PHÒNG HỌC (CYBER GLASS BENTO) */}
          <div className="lg:col-span-8">
            {activeCampus ? (
              <div className="bg-white/95 dark:bg-[var(--color-paper-2)] rounded-2xl border border-slate-200 dark:border-white/10 shadow-xl overflow-hidden min-h-[500px]">
                <div className="p-7 border-b border-slate-200 dark:border-white/10 flex justify-between items-center gap-3 flex-wrap bg-slate-50/80 dark:bg-[var(--color-paper)]">
                  <div>
                    <h2 className="text-2xl font-black text-slate-900 dark:text-white">{activeCampus.name}</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">{activeCampus.address}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsRoomModalOpen(true)}
                    className="flex items-center gap-2 eg-btn-gradient text-white px-5 py-2.5 rounded-full text-xs font-bold transition-all shadow-md cursor-pointer active:scale-95 uppercase tracking-wider"
                  >
                    <Plus className="w-4 h-4 stroke-[3]" /> Thêm phòng học
                  </button>
                </div>

                <div className="p-7 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {campusRooms.map((room) => (
                    <div key={room._id} className="p-6 rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] hover:border-[var(--color-azure)]/50 hover:shadow-lg transition-colors group flex flex-col justify-between">
                      <div>
                        <div className="flex justify-between items-start mb-3.5">
                          <div className="flex items-center space-x-2.5">
                            <div className="w-10 h-10 rounded-2xl bg-[var(--color-electric)]/15 border border-[var(--color-azure)]/30 text-[var(--color-azure)] flex items-center justify-center font-mono font-black text-xs shadow-sm">
                              {room.code || 'LAB'}
                            </div>
                            <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-[var(--color-electric)]/15 text-[var(--color-azure)] border border-[var(--color-azure)]/30">
                              {room.code}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setConfiguringRoom(room)}
                            aria-label={`Cấu hình sơ đồ 3D cho ${room.name}`}
                            className="p-2 text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] border border-transparent hover:border-[var(--color-rule)] rounded-full cursor-pointer transition"
                            title="Cấu hình sơ đồ phòng 3D"
                          >
                            <Sliders className="w-4 h-4 text-[var(--color-azure)]" />
                          </button>
                        </div>
                        <h3 className="font-bold text-[var(--color-ink)] text-base">{room.name}</h3>
                      </div>

                      <div className="pt-4 border-t border-[var(--color-rule)] mt-4 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-1.5 font-bold text-[var(--color-ink)] tabular-nums">
                            <Users className="w-3.5 h-3.5 text-[var(--color-azure)]" /> {room.capacity} chỗ ngồi
                          </span>
                          <span className="text-[11px] font-mono tabular-nums font-semibold text-[var(--color-ink-2)]">
                            {room.rows || 5} dãy × {room.cols || 8} máy
                          </span>
                        </div>

                        <div className="flex items-center flex-wrap gap-2 pt-1">
                          <span className="text-[11px] font-bold text-[var(--color-azure)] bg-[var(--color-electric)]/15 border border-[var(--color-azure)]/30 px-3 py-1 rounded-full">
                            {ROOM_TYPE_LABELS[room.type] || room.type || 'Phòng máy thực hành'}
                          </span>
                          <span className="text-[11px] font-bold text-[var(--color-ink-2)] bg-[var(--color-paper)] border border-[var(--color-rule)] px-3 py-1 rounded-full">
                            Lối đi trung tâm
                          </span>
                          <span className="text-[11px] font-bold text-[var(--color-ink-2)] bg-[var(--color-paper)] border border-[var(--color-rule)] px-3 py-1 rounded-full">
                            Cửa trước
                          </span>
                          {room.roomPhoto && (
                            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 rounded-full flex items-center gap-1">
                              <Camera className="w-3 h-3" /> Có ảnh phòng
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  {campusRooms.length === 0 && (
                    <div className="col-span-full py-20 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl">
                      <DoorOpen className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
                      <p className="text-slate-500 dark:text-slate-400 font-medium">Chưa có phòng học nào được thiết lập tại cơ sở này.</p>
                      <button
                        type="button"
                        onClick={() => setIsRoomModalOpen(true)}
                        className="mt-3 text-xs font-bold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                      >
                        + Bấm vào đây để thêm phòng học đầu tiên
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-500 dark:text-slate-400 italic">
                Chọn một cơ sở bên trái để xem chi tiết phòng học
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- MODAL THÊM CƠ SỞ --- */}
      <Modal isOpen={isCampusModalOpen} onClose={() => setIsCampusModalOpen(false)} title="Thêm cơ sở đào tạo mới">
        <form onSubmit={handleSaveCampus} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="campus-name" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[var(--color-azure)]" /> Tên cơ sở <span className="text-rose-500">*</span>
            </label>
            <input id="campus-name" name="name" required placeholder="Ví dụ: Cơ sở chính - Tòa nhà A" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 placeholder-slate-400 text-base sm:text-sm font-semibold focus:ring-2 focus:ring-[var(--color-electric)]/20 focus:border-[var(--color-azure)] transition-all" />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="campus-address" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[var(--color-azure)]" /> Địa chỉ chi tiết <span className="text-rose-500">*</span>
            </label>
            <input id="campus-address" name="address" required placeholder="Số 123, đường ABC, phường X..." className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 placeholder-slate-400 text-base sm:text-sm font-semibold focus:ring-2 focus:ring-[var(--color-electric)]/20 focus:border-[var(--color-azure)] transition-all" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="campus-phone" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[var(--color-azure)]" /> Số điện thoại
              </label>
              <input id="campus-phone" name="phone" placeholder="028.xxxx.xxxx" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="campus-manager" className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[var(--color-azure)]" /> Quản lý cơ sở
              </label>
              <select id="campus-manager" name="manager" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-slate-900 dark:text-slate-100 text-base sm:text-sm font-semibold transition-all">
                <option value="">-- Chọn nhân sự --</option>
                {staff.map(u => <option key={u._id} value={u._id}>{u.fullName}</option>)}
              </select>
            </div>
          </div>

          <div className="flex gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setIsCampusModalOpen(false)} className="flex-1 py-3 text-slate-500 dark:text-slate-400 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer text-xs uppercase tracking-wider">Hủy</button>
            <button type="submit" className="flex-[2] py-3 eg-btn-gradient text-white rounded-xl font-bold shadow-md transition-all cursor-pointer text-xs uppercase tracking-wider active:scale-95">Kích hoạt cơ sở</button>
          </div>
        </form>
      </Modal>

      {/* --- MODAL THÊM PHÒNG HỌC & PHÒNG THI --- */}
      <Modal isOpen={isRoomModalOpen} onClose={() => setIsRoomModalOpen(false)} title={`Thêm phòng vào ${activeCampus?.name}`}>
        <form onSubmit={handleSaveRoom} className="space-y-4">
          <div className="bg-[var(--color-electric)]/10 p-3.5 rounded-2xl border border-[var(--color-azure)]/30 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold text-[var(--color-azure)] uppercase">Cơ sở trực thuộc</p>
              <p className="text-sm font-black text-slate-900 dark:text-white">{activeCampus?.name}</p>
            </div>
            <Building2 className="w-5 h-5 text-[var(--color-azure)]" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="room-code" className="text-xs font-bold text-slate-700 dark:text-slate-300">Mã phòng thi *</label>
              <input id="room-code" name="code" required placeholder="VD: P302, LAB02" className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none font-mono uppercase text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-name" className="text-xs font-bold text-slate-700 dark:text-slate-300">Tên phòng học *</label>
              <input id="room-name" name="name" required placeholder="VD: Phòng Lab Máy tính 02" className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-rows" className="text-xs font-bold text-slate-700 dark:text-slate-300">Số dãy bàn</label>
              <input id="room-rows" name="rows" type="number" defaultValue="5" min="2" max="10" required className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-cols" className="text-xs font-bold text-slate-700 dark:text-slate-300">Số cột bàn</label>
              <input id="room-cols" name="cols" type="number" defaultValue="8" min="2" max="12" required className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-capacity" className="text-xs font-bold text-slate-700 dark:text-slate-300">Sức chứa (Máy/Học viên)</label>
              <input id="room-capacity" name="capacity" type="number" defaultValue="40" required className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100" />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="room-type" className="text-xs font-bold text-slate-700 dark:text-slate-300">Loại phòng</label>
              <select id="room-type" name="type" className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                <option value="Lab">Phòng máy thực hành</option>
                <option value="Theory">Phòng thi Laptop (BYOD)</option>
                <option value="Meeting">Hội trường / Trắc nghiệm chung</option>
              </select>
            </div>

            <div className="col-span-2 space-y-1.5">
              <label htmlFor="room-note" className="text-xs font-bold text-slate-700 dark:text-slate-300">Ghi chú thiết bị & camera</label>
              <textarea id="room-note" name="note" rows={2} placeholder="VD: 40 máy Core i7, 2 camera CCTV góc trước và góc sau..." className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl outline-none text-base sm:text-sm font-medium text-slate-900 dark:text-slate-100 resize-none" />
            </div>
          </div>

          <div className="flex gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button type="button" onClick={() => setIsRoomModalOpen(false)} className="flex-1 py-2.5 text-slate-500 dark:text-slate-400 font-bold text-xs hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer uppercase tracking-wider">Hủy</button>
            <button type="submit" className="flex-[2] py-2.5 eg-btn-gradient text-white rounded-xl font-bold text-xs shadow-md transition-all cursor-pointer uppercase tracking-wider active:scale-95">Lưu & Khởi tạo Phòng thi</button>
          </div>
        </form>
      </Modal>

      {/* MODAL CẤU HÌNH SƠ ĐỒ BÀN THI & NẠP ẢNH CHỤP PHÒNG THI */}
      {configuringRoom && (
        <RoomLayoutConfigModal
          isOpen={!!configuringRoom}
          onClose={() => setConfiguringRoom(null)}
          room={configuringRoom}
          onSave={() => {
            fetchData();
            setConfiguringRoom(null);
          }}
        />
      )}

    </div>
  );
}

function cn(...inputs: any[]) {
  return inputs.filter(Boolean).join(' ');
}