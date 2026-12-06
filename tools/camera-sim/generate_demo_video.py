# ==============================================================================
# EXAMGUARD AI - SYNTHETIC EXAM ROOM DEMO VIDEO GENERATOR (FOR TESTING WITHOUT CCTV)
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import argparse
import os
import cv2
import numpy as np


def generate_demo_video(output_path: str, seconds: int = 8, fps: int = 15, width: int = 960, height: int = 540):
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(output_path, fourcc, fps, (width, height))
    if not writer.isOpened():
        raise RuntimeError(f"Cannot open VideoWriter for {output_path}")

    total_frames = seconds * fps
    for idx in range(total_frames):
        frame = np.full((height, width, 3), (32, 38, 48), dtype=np.uint8)

        # Draw 2 rows x 3 desks grid
        for r in range(2):
            for c in range(3):
                dx = 110 + c * 260
                dy = 130 + r * 200
                cv2.rectangle(frame, (dx, dy), (dx + 190, dy + 85), (120, 95, 70), -1)
                cv2.rectangle(frame, (dx, dy), (dx + 190, dy + 85), (180, 150, 110), 2)
                cv2.putText(
                    frame,
                    f"SEAT {r+1}-{c+1}",
                    (dx + 12, dy + 28),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.55,
                    (230, 240, 255),
                    1,
                    cv2.LINE_AA,
                )

                # Animate subtle student silhouette above each desk
                shift = int(4 * np.sin(idx * 0.2 + c))
                head_center = (dx + 95 + shift, dy - 22)
                cv2.circle(frame, head_center, 18, (205, 185, 165), -1)
                cv2.ellipse(frame, (dx + 95, dy + 5), (36, 20), 0, 180, 360, (60, 120, 200), -1)

        cv2.putText(
            frame,
            f"EXAMGUARD SIMULATED CCTV | FRAME {idx+1}/{total_frames}",
            (20, 36),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.7,
            (100, 235, 255),
            2,
            cv2.LINE_AA,
        )
        writer.write(frame)

    writer.release()
    print(f"[DEMO VIDEO] Generated {output_path} ({total_frames} frames @ {fps} FPS)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate synthetic exam room video for RTSP/CCTV simulation.")
    parser.add_argument("--out", default="tools/camera-sim/sample_room.mp4", help="Output mp4 path")
    parser.add_argument("--seconds", type=int, default=6, help="Duration in seconds")
    args = parser.parse_args()
    generate_demo_video(args.out, seconds=args.seconds)
