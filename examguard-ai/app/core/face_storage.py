import os
import sys
import json
import tempfile
import threading
import numpy as np
from datetime import datetime
from typing import Dict, List, Optional, Tuple, Any
from pathlib import Path

# Force UTF-8 encoding on Windows console
if hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
if hasattr(sys.stderr, 'reconfigure'):
    try:
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass

try:
    from pymongo import MongoClient
except ImportError:
    MongoClient = None

from app.config import settings
from app.schemas.models import FaceRecognitionCandidate, EmployeeFaceProfile

class FaceStorage:
    """
    Manages vector storage and metadata for enrolled employees.
    Directly connected to MongoDB ('employees' collection with embedded 'face_embeddings')
    with in-memory vector indexing for ultra-fast sub-millisecond cosine similarity search.
    """

    def __init__(self, db_file: Path = settings.DB_PATH):
        self.db_file = Path(db_file)
        self.profiles: Dict[str, Dict[str, Any]] = {}
        self.alias_map: Dict[str, str] = {}
        self.use_mongodb = settings.USE_MONGODB
        self._lock = threading.RLock()
        self._mongo_client = None
        self._init_storage()

    def _register_aliases(self, canonical_key: str, *aliases: Optional[str]):
        for raw in aliases:
            if raw is None:
                continue
            key = str(raw).strip()
            if key and key != canonical_key:
                self.alias_map[key] = canonical_key
                self.alias_map[key.lower()] = canonical_key

    def _extract_embeddings_from_doc(self, doc: Dict[str, Any]) -> Tuple[Dict[str, List[float]], List[str]]:
        face_angles = doc.get("faceAngles", {})
        embeddings: Dict[str, List[float]] = {}
        registered_angles: List[str] = []

        if isinstance(face_angles, dict):
            for angle, vec in face_angles.items():
                if isinstance(vec, list) and len(vec) > 0:
                    embeddings[angle] = [float(x) for x in vec]
                    registered_angles.append(angle)

        if not embeddings and doc.get("faceDescriptor"):
            vec = doc.get("faceDescriptor")
            if isinstance(vec, list) and len(vec) > 0:
                embeddings["straight"] = [float(x) for x in vec]
                registered_angles.append("straight")

        return embeddings, registered_angles

    def _get_mongo_client(self):
        if MongoClient is None:
            return None
        with self._lock:
            if self._mongo_client is not None:
                return self._mongo_client
            try:
                client = MongoClient(settings.MONGODB_URI, serverSelectionTimeoutMS=2500)
                client.admin.command('ping')
                self._mongo_client = client
                return self._mongo_client
            except Exception as e:
                print(f"[FaceStorage] ⚠️ MongoDB Connection Warning: {e}")
                return None

    def _get_collection(self):
        client = self._get_mongo_client()
        if client is not None:
            try:
                db_name = settings.MONGODB_DB_NAME or "examguard_ai_db"
                return client, client[db_name]["users"]
            except Exception:
                return None, None
        return None, None

    def _init_storage(self):
        """Initializes storage from MongoDB (examguard_ai_db), syncing to JSON."""
        loaded_from_mongo = self._load_from_mongodb()
        if not loaded_from_mongo:
            self._load_from_json()

    def _load_from_mongodb(self) -> bool:
        """Loads all users, students, teachers, and legacy employees with face vectors from MongoDB."""
        client = self._get_mongo_client()
        if client is None:
            return False

        try:
            db_name = settings.MONGODB_DB_NAME or "examguard_ai_db"
            db = client[db_name]
            profiles = {}
            self.alias_map = {}

            face_query = {
                "$or": [
                    {"isFaceRegistered": True},
                    {"faceAngles.straight": {"$exists": True, "$ne": []}},
                    {"faceDescriptor": {"$exists": True, "$ne": []}}
                ]
            }

            # 1. Users collection
            try:
                user_docs = list(db["users"].find(face_query))
                for doc in user_docs:
                    u_id = str(doc.get("_id"))
                    email = str(doc.get("email") or "").strip()
                    embeddings, registered_angles = self._extract_embeddings_from_doc(doc)
                    if not embeddings:
                        continue

                    all_vecs = [np.array(v, dtype=np.float32) for v in embeddings.values()]
                    avg_vec = np.mean(all_vecs, axis=0)
                    norm = np.linalg.norm(avg_vec)
                    if norm > 1e-6:
                        avg_vec = avg_vec / norm
                    primary_embedding = [float(x) for x in avg_vec.tolist()]

                    image_paths = doc.get("faceAnglePhotos") or {}
                    primary_avatar = doc.get("facePhoto") or doc.get("avatar")

                    profile_data = {
                        "employee_id": u_id,
                        "user_id": u_id,
                        "email": email,
                        "full_name": doc.get("fullName") or email or u_id,
                        "department": doc.get("department") or "Vận hành",
                        "company_id": "EXAMGUARD",
                        "shift_id": "CA_THI",
                        "image_path": primary_avatar,
                        "image_paths": image_paths if isinstance(image_paths, dict) else {},
                        "created_at": doc.get("createdAt", datetime.now()).isoformat() if isinstance(doc.get("createdAt"), datetime) else str(doc.get("createdAt", "")),
                        "embeddings": embeddings,
                        "embedding": primary_embedding,
                        "registered_angles": registered_angles
                    }

                    profiles[u_id] = profile_data
                    self._register_aliases(u_id, email, doc.get("employee_id"), doc.get("studentCode"), doc.get("teacherCode"))
            except Exception as user_err:
                print(f"[FaceStorage] Note reading users: {user_err}")

            # 2. Students & Teachers collections (sync aliases & standalone enrollments)
            col_names = set(db.list_collection_names())
            for col_name, code_field, default_dept in (
                ("students", "studentCode", "Thí sinh"),
                ("teachers", "teacherCode", "Giảng viên / Giám thị"),
            ):
                if col_name not in col_names:
                    continue
                try:
                    for doc in db[col_name].find({}):
                        doc_id = str(doc.get("_id"))
                        linked_uid = str(doc.get("user")) if doc.get("user") else ""
                        code_val = str(doc.get(code_field) or "").strip()
                        email = str(doc.get("email") or "").strip()

                        if linked_uid and linked_uid in profiles:
                            self._register_aliases(linked_uid, doc_id, code_val, email)
                            continue
                        if email and email in self.alias_map:
                            self._register_aliases(self.alias_map[email], doc_id, code_val, linked_uid)
                            continue

                        embeddings, registered_angles = self._extract_embeddings_from_doc(doc)
                        if not embeddings:
                            continue

                        all_vecs = [np.array(v, dtype=np.float32) for v in embeddings.values()]
                        avg_vec = np.mean(all_vecs, axis=0)
                        norm = np.linalg.norm(avg_vec)
                        if norm > 1e-6:
                            avg_vec = avg_vec / norm
                        primary_embedding = [float(x) for x in avg_vec.tolist()]

                        canonical = linked_uid or doc_id
                        profiles[canonical] = {
                            "employee_id": canonical,
                            "user_id": linked_uid or doc_id,
                            "email": email,
                            "full_name": doc.get("fullName") or doc.get("name") or code_val or canonical,
                            "department": doc.get("department") or default_dept,
                            "company_id": "EXAMGUARD",
                            "shift_id": "CA_THI",
                            "image_path": doc.get("facePhoto") or doc.get("avatar"),
                            "image_paths": doc.get("faceAnglePhotos") if isinstance(doc.get("faceAnglePhotos"), dict) else {},
                            "created_at": doc.get("createdAt", datetime.now()).isoformat() if isinstance(doc.get("createdAt"), datetime) else str(doc.get("createdAt", "")),
                            "embeddings": embeddings,
                            "embedding": primary_embedding,
                            "registered_angles": registered_angles,
                        }
                        self._register_aliases(canonical, doc_id, linked_uid, code_val, email)
                except Exception as col_err:
                    print(f"[FaceStorage] Note reading {col_name}: {col_err}")

            # 3. Fallback: employees collection
            if "employees" in col_names:
                try:
                    emp_docs = list(db["employees"].find({"is_active": True}))
                    for doc in emp_docs:
                        emp_id = str(doc.get("employee_id"))
                        if emp_id in profiles or emp_id in self.alias_map:
                            continue
                        embeddings = {}
                        image_paths = {}
                        registered_angles = []
                        for f in doc.get("face_embeddings", []):
                            angle = f.get("angle_type", "straight")
                            vec = f.get("embedding", [])
                            img = f.get("image_path")
                            if vec and len(vec) > 0:
                                embeddings[angle] = [float(x) for x in vec]
                                registered_angles.append(angle)
                            if img:
                                image_paths[angle] = img
                        if not embeddings:
                            continue
                        all_vecs = [np.array(v, dtype=np.float32) for v in embeddings.values()]
                        avg_vec = np.mean(all_vecs, axis=0)
                        norm = np.linalg.norm(avg_vec)
                        if norm > 1e-6:
                            avg_vec = avg_vec / norm
                        primary_embedding = [float(x) for x in avg_vec.tolist()]
                        primary_avatar = doc.get("avatar_url") or image_paths.get("straight")
                        profiles[emp_id] = {
                            "employee_id": emp_id,
                            "full_name": doc.get("full_name") or emp_id,
                            "department": doc.get("department") or "Thí sinh",
                            "company_id": doc.get("company_id") or "EXAMGUARD",
                            "shift_id": doc.get("shift_id") or "CA_THI",
                            "image_path": primary_avatar,
                            "image_paths": image_paths,
                            "created_at": doc.get("created_at", "").isoformat() if isinstance(doc.get("created_at"), datetime) else str(doc.get("created_at", "")),
                            "embeddings": embeddings,
                            "embedding": primary_embedding,
                            "registered_angles": registered_angles
                        }
                        self._register_aliases(emp_id, doc.get("email"), str(doc.get("_id")))
                except Exception as emp_err:
                    print(f"[FaceStorage] Note reading employees: {emp_err}")

            if profiles:
                with self._lock:
                    self.profiles = profiles
                self._save_to_json()
                print(f"[FaceStorage] ✅ Đã nạp thành công {len(self.profiles)} hồ sơ khuôn mặt ({len(self.alias_map)} alias) từ MongoDB ({db_name})!")
                return True
            return False
        except Exception as e:
            print(f"[FaceStorage] ⚠️ Lỗi đọc dữ liệu từ MongoDB: {e}")
            return False

    def _get_encryption_key_bytes(self) -> Optional[bytes]:
        raw = getattr(settings, "FACE_DB_ENCRYPTION_KEY", "") or os.getenv("FACE_DB_ENCRYPTION_KEY", "")
        raw = str(raw).strip()
        if not raw:
            return None
        import hashlib
        return hashlib.sha256(raw.encode("utf-8")).digest()

    def _load_from_json(self):
        with self._lock:
            if self.db_file.exists():
                try:
                    with open(self.db_file, "r", encoding="utf-8") as f:
                        data = json.load(f)
                    if isinstance(data, dict) and data.get("enc") == "AES-256-GCM":
                        key = self._get_encryption_key_bytes()
                        if not key:
                            print("[FaceStorage] ⚠️ File vector DB được mã hóa nhưng thiếu FACE_DB_ENCRYPTION_KEY.")
                            self.profiles = {}
                            return
                        import base64
                        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
                        nonce = base64.b64decode(data["nonce"])
                        ct = base64.b64decode(data["ciphertext"])
                        plaintext = AESGCM(key).decrypt(nonce, ct, b"examguard-faces-v1")
                        data = json.loads(plaintext.decode("utf-8"))
                    self.profiles = data.get("profiles", {})
                    self.alias_map = {}
                    for canon_key, prof in self.profiles.items():
                        self._register_aliases(
                            canon_key,
                            prof.get("user_id"),
                            prof.get("employee_id"),
                            prof.get("email"),
                        )
                    print(f"[FaceStorage] Đã nạp {len(self.profiles)} hồ sơ từ cache JSON ({self.db_file}).")
                except Exception as e:
                    print(f"[FaceStorage] Error loading JSON vector DB: {e}")
                    self.profiles = {}
            else:
                self.profiles = {}

    def _save_to_json(self):
        with self._lock:
            tmp_path = None
            try:
                self.db_file.parent.mkdir(parents=True, exist_ok=True)
                payload = {"profiles": self.profiles, "updated_at": datetime.now().isoformat()}
                out_obj = payload
                key = self._get_encryption_key_bytes()
                if key:
                    try:
                        import base64
                        import secrets
                        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
                        nonce = secrets.token_bytes(12)
                        raw_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                        ct = AESGCM(key).encrypt(nonce, raw_bytes, b"examguard-faces-v1")
                        out_obj = {
                            "enc": "AES-256-GCM",
                            "v": 1,
                            "nonce": base64.b64encode(nonce).decode("ascii"),
                            "ciphertext": base64.b64encode(ct).decode("ascii"),
                            "updated_at": payload["updated_at"],
                        }
                    except ImportError:
                        print("[FaceStorage] ⚠️ Thiếu thư viện cryptography — lưu JSON thường (cài cryptography để bật AES-256-GCM).")
                fd, tmp_path = tempfile.mkstemp(prefix=".faces_db_", suffix=".tmp", dir=str(self.db_file.parent))
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(out_obj, f, indent=2, ensure_ascii=False)
                os.replace(tmp_path, self.db_file)
            except Exception as e:
                if tmp_path and os.path.exists(tmp_path):
                    try:
                        os.unlink(tmp_path)
                    except Exception:
                        pass
                print(f"[FaceStorage] Error saving vector DB JSON: {e}")

    def _migrate_json_to_mongodb(self):
        """Migrates local JSON profiles into MongoDB."""
        for emp_id, p in self.profiles.items():
            embeddings = {}
            for angle, vec in p.get("embeddings", {}).items():
                embeddings[angle] = np.array(vec, dtype=np.float32)
            if not embeddings and p.get("embedding"):
                embeddings["straight"] = np.array(p["embedding"], dtype=np.float32)

            self._save_to_mongodb(
                employee_id=emp_id,
                full_name=p.get("full_name"),
                department=p.get("department"),
                embeddings=embeddings,
                image_paths=p.get("image_paths") or {"straight": p.get("image_path")}
            )

    def _save_to_mongodb(
        self,
        employee_id: str,
        full_name: Optional[str],
        department: Optional[str],
        embeddings: Dict[str, np.ndarray],
        image_paths: Optional[Dict[str, str]] = None,
        company_id: str = "EXAMGUARD",
        shift_id: str = "CA_THI"
    ) -> bool:
        """Saves employee record and all face embeddings directly into MongoDB."""
        client, collection = self._get_collection()
        if collection is None:
            return False

        try:
            primary_avatar = None
            if image_paths:
                primary_avatar = image_paths.get("straight") or next(iter(image_paths.values()), None)

            face_embeddings_list = []
            face_angles = {}
            for angle, vec in embeddings.items():
                if vec is not None:
                    vec_list = [float(x) for x in vec.tolist()]
                    face_angles[angle] = vec_list
                    img_path = image_paths.get(angle) if image_paths else None
                    face_embeddings_list.append({
                        "angle_type": angle,
                        "embedding": vec_list,
                        "image_path": img_path,
                        "created_at": datetime.now()
                    })

            user_id_str = str(employee_id)
            is_valid_oid = len(user_id_str) == 24 and all(c in '0123456789abcdefABCDEF' for c in user_id_str)
            if is_valid_oid:
                try:
                    from bson import ObjectId
                    query_filter = {
                        "$or": [
                            {"_id": ObjectId(user_id_str)},
                            {"email": user_id_str},
                            {"employee_id": user_id_str}
                        ]
                    }
                except Exception:
                    query_filter = {"$or": [{"email": user_id_str}, {"employee_id": user_id_str}]}
            else:
                query_filter = {"$or": [{"email": user_id_str}, {"employee_id": user_id_str}]}

            update_doc = {
                "isFaceRegistered": True,
                "faceRegisteredAt": datetime.now(),
                "face_embeddings": face_embeddings_list,
                "is_active": True
            }
            if full_name:
                update_doc["fullName"] = full_name
            if department:
                update_doc["department"] = department
            if primary_avatar:
                update_doc["facePhoto"] = primary_avatar
                update_doc["avatar_url"] = primary_avatar
            if face_angles:
                update_doc["faceAngles"] = face_angles
                if "straight" in face_angles:
                    update_doc["faceDescriptor"] = face_angles["straight"]
            if image_paths:
                update_doc["faceAnglePhotos"] = image_paths

            res = collection.update_one(query_filter, {"$set": update_doc})
            if res.matched_count == 0:
                print(f"[FaceStorage] ℹ️ Không tìm thấy user '{employee_id}' trong collection users (bỏ qua upsert để tránh rác schema).")
                return False

            print(f"[FaceStorage] 💾 Đã lưu thành công dữ liệu khuôn mặt cho '{employee_id}' vào MongoDB!")
            return True
        except Exception as e:
            print(f"[FaceStorage] ❌ Lỗi khi lưu vào MongoDB: {e}")
            return False

    def save_face(
        self,
        employee_id: str,
        embedding: np.ndarray,
        full_name: Optional[str] = None,
        department: Optional[str] = None,
        image_path: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None
    ) -> bool:
        """Saves a single-angle face embedding."""
        return self.save_face_multi_angle(
            employee_id=employee_id,
            embeddings={"straight": embedding},
            full_name=full_name,
            department=department,
            image_paths={"straight": image_path} if image_path else None,
            metadata=metadata
        )

    def save_face_multi_angle(
        self,
        employee_id: str,
        embeddings: Dict[str, np.ndarray],
        full_name: Optional[str] = None,
        department: Optional[str] = None,
        image_paths: Optional[Dict[str, str]] = None,
        metadata: Optional[Dict[str, Any]] = None
    ) -> bool:
        """
        Saves multi-angle face embeddings directly into MongoDB and updates memory state.
        """
        now_str = datetime.now().isoformat()
        embeddings_json = {}
        all_vecs = []

        for angle, vec in embeddings.items():
            if vec is not None:
                vec_list = [float(x) for x in vec.tolist()]
                embeddings_json[angle] = vec_list
                all_vecs.append(vec)

        if all_vecs:
            avg_vec = np.mean(all_vecs, axis=0)
            avg_norm = np.linalg.norm(avg_vec)
            if avg_norm > 1e-6:
                avg_vec = avg_vec / avg_norm
            primary_embedding = [float(x) for x in avg_vec.tolist()]
        else:
            primary_embedding = []

        registered_angles = list(embeddings_json.keys())
        primary_image = image_paths.get("straight") if image_paths else None
        if not primary_image and image_paths:
            primary_image = next(iter(image_paths.values()), None)

        # 1. Update in-memory profile & alias map
        self.profiles[employee_id] = {
            "employee_id": employee_id,
            "full_name": full_name or employee_id,
            "department": department or "N/A",
            "image_path": primary_image,
            "image_paths": image_paths or {},
            "created_at": now_str,
            "metadata": metadata or {},
            "embedding": primary_embedding,
            "embeddings": embeddings_json,
            "registered_angles": registered_angles
        }
        if isinstance(metadata, dict):
            self._register_aliases(
                employee_id,
                metadata.get("user_id"),
                metadata.get("email"),
                metadata.get("student_code"),
                metadata.get("teacher_code"),
            )

        # 2. Save directly to MongoDB
        if self.use_mongodb:
            self._save_to_mongodb(
                employee_id=employee_id,
                full_name=full_name,
                department=department,
                embeddings=embeddings,
                image_paths=image_paths
            )

        # 3. Backup to JSON
        self._save_to_json()
        return True

    def get_face(self, employee_id: str) -> Optional[Dict[str, Any]]:
        if not employee_id:
            return None
        key = str(employee_id).strip()
        if key in self.profiles:
            return self.profiles[key]
        canonical = self.alias_map.get(key) or self.alias_map.get(key.lower())
        if canonical and canonical in self.profiles:
            return self.profiles[canonical]
        return None

    def get_face_vectors(self, employee_id: str) -> List[Tuple[str, np.ndarray]]:
        """Returns list of (angle_name, numpy_vector) for an employee."""
        profile = self.get_face(employee_id)
        if not profile:
            return []
        vectors = []
        if "embeddings" in profile and isinstance(profile["embeddings"], dict):
            for angle, vec in profile["embeddings"].items():
                if vec:
                    vectors.append((angle, np.array(vec, dtype=np.float32)))
        elif "embedding" in profile and profile["embedding"]:
            vectors.append(("straight", np.array(profile["embedding"], dtype=np.float32)))
        return vectors

    def delete_face(self, employee_id: str) -> bool:
        """Deletes face and employee from MongoDB and memory. Returns True only if a record was removed."""
        with self._lock:
            to_delete = []
            for k, v in list(self.profiles.items()):
                if (k == employee_id or
                    v.get("user_id") == employee_id or
                    v.get("employee_id") == employee_id or
                    v.get("email") == employee_id):
                    to_delete.append(k)
            for k in to_delete:
                self.profiles.pop(k, None)
            self.alias_map = {ak: av for ak, av in self.alias_map.items() if av not in to_delete and ak != employee_id}
            if to_delete:
                self._save_to_json()

        mongo_modified = 0
        if self.use_mongodb:
            _, collection = self._get_collection()
            if collection is not None:
                try:
                    user_id_str = str(employee_id)
                    is_valid_oid = len(user_id_str) == 24 and all(c in '0123456789abcdefABCDEF' for c in user_id_str)
                    if is_valid_oid:
                        try:
                            from bson import ObjectId
                            query_filter = {"$or": [{"_id": ObjectId(user_id_str)}, {"email": user_id_str}, {"employee_id": user_id_str}]}
                        except Exception:
                            query_filter = {"$or": [{"email": user_id_str}, {"employee_id": user_id_str}]}
                    else:
                        query_filter = {"$or": [{"email": user_id_str}, {"employee_id": user_id_str}]}

                    res = collection.update_one(
                        query_filter,
                        {"$set": {
                            "isFaceRegistered": False,
                            "faceRegisteredAt": None,
                            "facePhoto": "",
                            "faceAngles": {"straight": [], "left": [], "right": [], "up": [], "down": []},
                            "faceAnglePhotos": {"straight": "", "left": "", "right": "", "up": "", "down": ""},
                            "faceDescriptor": [],
                            "face_embeddings": []
                        }}
                    )
                    mongo_modified = int(getattr(res, "matched_count", 0))
                    if mongo_modified > 0:
                        print(f"[FaceStorage] 🗑️ Đã xóa khuôn mặt '{employee_id}' khỏi MongoDB!")
                except Exception as e:
                    print(f"[FaceStorage] Lỗi khi xóa khỏi MongoDB: {e}")
        return bool(to_delete or mongo_modified > 0)

    def clear_all(self, delete_images: bool = False) -> int:
        """Purges local cache and reloads ONLY genuine profiles from examguard_ai_db."""
        count = len(self.profiles)
        self.profiles = {}
        self.alias_map = {}
        if self.db_file.exists():
            try:
                self.db_file.unlink()
            except Exception:
                pass

        # Delete image files in registered_faces
        if delete_images:
            reg_dir = settings.DATA_DIR / "registered_faces"
            if reg_dir.exists():
                for img_file in reg_dir.glob("*.*"):
                    try:
                        img_file.unlink()
                    except Exception as e:
                        print(f"[FaceStorage] Error removing image {img_file}: {e}")

        # Reload clean from MongoDB examguard_ai_db
        self._load_from_mongodb()
        print(f"[FaceStorage] 🧹 Đã xoá sạch cache dữ liệu cũ và đồng bộ lại {len(self.profiles)} tài khoản chuẩn!")
        return count

    def list_faces(self) -> List[EmployeeFaceProfile]:
        seen_users = set()
        res = []
        for emp_id, p in self.profiles.items():
            u_id = p.get("user_id") or p.get("employee_id") or emp_id
            if u_id in seen_users:
                continue
            seen_users.add(u_id)
            angles = p.get("registered_angles", ["straight"])
            res.append(EmployeeFaceProfile(
                employee_id=u_id,
                full_name=p.get("full_name"),
                department=p.get("department"),
                created_at=p.get("created_at", ""),
                image_path=p.get("image_path"),
                embedding_dim=len(p.get("embedding", [])),
                registered_angles=angles
            ))
        return res

    def search_similar_faces(
        self,
        query_embedding: np.ndarray,
        top_k: int = 5,
        threshold: float = settings.SIMILARITY_THRESHOLD
    ) -> List[FaceRecognitionCandidate]:
        """
        Calculates cosine similarities across ALL stored angles for every employee
        and returns the best matching candidate and angle.
        """
        if query_embedding is None or len(self.profiles) == 0:
            return []

        query_norm = np.linalg.norm(query_embedding)
        if query_norm == 0:
            return []
        norm_query = query_embedding / query_norm

        candidates: List[Tuple[str, str, float, str]] = []
        seen_users = set()

        for emp_id, profile in self.profiles.items():
            u_id = profile.get("user_id") or profile.get("employee_id") or emp_id
            if u_id in seen_users:
                continue
            seen_users.add(u_id)

            best_sim_for_user = 0.0
            best_angle_for_user = "straight"

            # Check all registered angles
            vectors = self.get_face_vectors(emp_id)
            for angle_name, db_vec in vectors:
                db_norm = np.linalg.norm(db_vec)
                if db_norm == 0 or len(norm_query) != len(db_vec):
                    continue
                sim = float(np.dot(norm_query, db_vec / db_norm))
                sim = float(np.clip(sim, 0.0, 1.0))
                if sim > best_sim_for_user:
                    best_sim_for_user = sim
                    best_angle_for_user = angle_name

            candidates.append((u_id, profile.get("full_name", u_id), best_sim_for_user, best_angle_for_user))

        candidates.sort(key=lambda x: x[2], reverse=True)

        results = []
        for emp_id, full_name, sim, matched_angle in candidates[:top_k]:
            results.append(FaceRecognitionCandidate(
                employee_id=emp_id,
                full_name=full_name,
                similarity=round(sim, 4),
                matched_angle=matched_angle
            ))

        return results

    def find_duplicate_owner(
        self,
        query_embedding: np.ndarray,
        exclude_ids: Optional[List[str]] = None,
        threshold: float = 0.70,
    ) -> Optional[Dict[str, Any]]:
        """
        Checks whether query_embedding matches an existing enrolled profile OTHER than the target owner.
        Uses alias_map and exclude_ids so updating one's own profile never false-positives.
        """
        if query_embedding is None or len(self.profiles) == 0:
            return None

        q_norm = np.linalg.norm(query_embedding)
        if q_norm == 0:
            return None
        norm_query = query_embedding / q_norm

        excluded_raw = set()
        excluded_canon = set()
        for raw in (exclude_ids or []):
            if raw is None:
                continue
            s = str(raw).strip()
            if not s:
                continue
            excluded_raw.add(s)
            excluded_raw.add(s.lower())
            mapped = self.alias_map.get(s) or self.alias_map.get(s.lower())
            if mapped:
                excluded_canon.add(mapped)
            if s in self.profiles:
                excluded_canon.add(s)

        best_match: Optional[Dict[str, Any]] = None
        best_sim = 0.0
        seen_users = set()

        for emp_id, profile in self.profiles.items():
            u_id = str(profile.get("user_id") or profile.get("employee_id") or emp_id)
            if u_id in seen_users:
                continue
            seen_users.add(u_id)

            profile_keys = {
                str(emp_id).strip(),
                str(emp_id).strip().lower(),
                u_id.strip(),
                u_id.strip().lower(),
                str(profile.get("employee_id") or "").strip(),
                str(profile.get("employee_id") or "").strip().lower(),
                str(profile.get("email") or "").strip(),
                str(profile.get("email") or "").strip().lower(),
            }
            if emp_id in excluded_canon or u_id in excluded_canon or (profile_keys & excluded_raw):
                continue

            vectors = self.get_face_vectors(emp_id)
            top_user_sim = 0.0
            top_angle = "straight"
            for angle_name, db_vec in vectors:
                db_norm = np.linalg.norm(db_vec)
                if db_norm == 0 or len(norm_query) != len(db_vec):
                    continue
                sim = float(np.clip(np.dot(norm_query, db_vec / db_norm), 0.0, 1.0))
                if sim > top_user_sim:
                    top_user_sim = sim
                    top_angle = angle_name

            if top_user_sim >= threshold and top_user_sim > best_sim:
                best_sim = top_user_sim
                best_match = {
                    "employee_id": u_id,
                    "full_name": profile.get("full_name") or profile.get("email") or u_id,
                    "email": profile.get("email") or "",
                    "similarity": round(top_user_sim, 4),
                    "matched_angle": top_angle,
                }

        return best_match
