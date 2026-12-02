# Runs Kyra-EtoE's A4 calibration with the camera at 1280x720 (the kiosk's resolution).
# Usage (from ~/KYRA/Kyra-EtoE): python -X faulthandler ~/KYRA/Kyra-backend/jetson/calibrate_1280.py [camera_index]
#
# Kyra-EtoE's calibration tool opens the camera with OpenCV, which defaults to 640x480; the kiosk's browser takes
# its photos at 1280x720 (720x1280 after the ccw90 rotation). This wraps cv2.VideoCapture for this one run so the
# camera opens at the kiosk's resolution. Kyra-EtoE's code is not changed. jetson/calibrate.sh runs this and
# checks the result before installing it.
import os
import runpy
import sys

import cv2

W, H = int(os.environ.get("CAL_W", 1280)), int(os.environ.get("CAL_H", 720))
CAM = sys.argv[1] if len(sys.argv) > 1 else "0"
_Original = cv2.VideoCapture


class VideoCapture(_Original):
    """cv2.VideoCapture that asks for the kiosk's resolution (MJPG, which USB cameras need for 720p at 30 fps)."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if self.isOpened():
            self.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            self.set(cv2.CAP_PROP_FRAME_WIDTH, W)
            self.set(cv2.CAP_PROP_FRAME_HEIGHT, H)
            got = (int(self.get(cv2.CAP_PROP_FRAME_WIDTH)), int(self.get(cv2.CAP_PROP_FRAME_HEIGHT)))
            print(f"   camera opened at {got[0]}x{got[1]}" + ("" if got == (W, H) else f"  (asked for {W}x{H}!)"), flush=True)


cv2.VideoCapture = VideoCapture
sys.argv = ["src/height/pipeline.py", "--target", "object", "--mode", "webcam",
            "--ref-object-cm", "29.7", "--rotate", "ccw90", "--left-cam", CAM]
runpy.run_path("src/height/pipeline.py", run_name="__main__")
