-- ==============================================================================
-- EXAMGUARD AI - DỮ LIỆU DEMO CHO MÔI TRƯỜNG PHÁT TRIỂN / BẢO VỆ ĐATN (DEV ONLY)
-- KHÔNG CHẠY FILE NÀY TRÊN MÔI TRƯỜNG PRODUCTION!
-- ==============================================================================

USE examguard_db;

-- Tài khoản demo (chỉ dùng nội bộ DEV; đổi mật khẩu ngay nếu chạy trên mạng nội bộ)
-- Hash bcrypt 10 vòng cho mật khẩu demo '123456'
INSERT INTO users (id, username, password_hash, role, ho_ten, email, sdt)
VALUES
(1, 'admin@examguard.edu.vn', '$2b$10$w85xN.22U3QzJzU6i92tCOp4KjP4BskrJq3M1c4fO/y0n8R2sD/Vq', 'admin', 'Hội Đồng Khảo Thí Admin', 'admin@examguard.edu.vn', '0912345678'),
(2, 'anguyen@examguard.edu.vn', '$2b$10$w85xN.22U3QzJzU6i92tCOp4KjP4BskrJq3M1c4fO/y0n8R2sD/Vq', 'teacher', 'TS. Nguyễn Văn An', 'anguyen@examguard.edu.vn', '0987654321'),
(3, 'son.luc@sinhvien.edu.vn', '$2b$10$w85xN.22U3QzJzU6i92tCOp4KjP4BskrJq3M1c4fO/y0n8R2sD/Vq', 'student', 'Lục Văn Sơn', 'son.luc@sinhvien.edu.vn', '0388999888')
ON DUPLICATE KEY UPDATE ho_ten=VALUES(ho_ten);

INSERT INTO giang_vien (id, user_id, ma_gv, ho_ten, email, khoa_id, face_status)
VALUES (1, 2, 'GV001', 'TS. Nguyễn Văn An', 'anguyen@examguard.edu.vn', 1, 'APPROVED')
ON DUPLICATE KEY UPDATE ho_ten=VALUES(ho_ten);

INSERT INTO sinh_vien (id, user_id, ma_sv, ho_ten, ngay_sinh, gioi_tinh, email, lop_id, face_status)
VALUES (1, 3, '2310900087', 'Lục Văn Sơn', '2005-01-01', 'M', 'son.luc@sinhvien.edu.vn', 1, 'APPROVED')
ON DUPLICATE KEY UPDATE ho_ten=VALUES(ho_ten);

INSERT INTO ca_thi (id, ma_ca_thi, ten_ca_thi, mon_hoc_id, hoc_ky_id, phong_thi_id, hinh_thuc_thi, de_thi_mongo_id, ngay_thi, gio_bat_dau, gio_ket_thuc, trang_thai_ca)
VALUES (1, 'CA_TOANROIRAC_20261018', 'Thi Kết Thúc Học Phần: Toán Rời Rạc & Mạch Logic', 2, 1, 1, 'ONLINE_QUIZ', 'default_exam_mongo_id', '2026-10-18', '08:00:00', '10:00:00', 'ACTIVE')
ON DUPLICATE KEY UPDATE ten_ca_thi=VALUES(ten_ca_thi);

INSERT INTO phan_cong_coi_thi (id, ca_thi_id, giang_vien_id, vai_tro)
VALUES (1, 1, 1, 'GIAM_THI_1')
ON DUPLICATE KEY UPDATE vai_tro=VALUES(vai_tro);

INSERT INTO sinh_vien_ca_thi (id, ca_thi_id, sinh_vien_id, so_bao_danh, vi_tri_ngoi, trang_thai, diem_uy_tin, diem_thi)
VALUES (1, 1, 1, 'SBD-2310900087', 'R1-C1', 'checkin', 100, 9.5)
ON DUPLICATE KEY UPDATE vi_tri_ngoi=VALUES(vi_tri_ngoi);
