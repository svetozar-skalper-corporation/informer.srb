import { FilesetResolver, FaceLandmarker } from "/vendor/vision_bundle.mjs";

let landmarker = null;
let lastTimestamp = 0;

async function init(options) {
  self.postMessage({ type: "debug", message: "worker init" });
  const vision = await FilesetResolver.forVisionTasks("/vendor/wasm/", true);
  self.postMessage({ type: "debug", message: "wasm ready" });
  const modelBuffer = await (
    await fetch("/models/face_landmarker.task")
  ).arrayBuffer();
  self.postMessage({
    type: "debug",
    message: `model ${modelBuffer.byteLength}`,
  });
  landmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetBuffer: new Uint8Array(modelBuffer),
      delegate: options?.delegate === "GPU" ? "GPU" : "CPU",
    },
    runningMode: "VIDEO",
    numFaces: 3,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputFaceBlendshapes: true,
  });
  self.postMessage({ type: "ready" });
  self.postMessage({ type: "debug", message: "model ready" });
}

self.onmessage = async (event) => {
  const message = event.data;
  try {
    if (message.type === "init") {
      await init(message);
      return;
    }
    if (message.type !== "frame" || !landmarker) return;

    self.postMessage({ type: "debug", message: "frame received" });
    const started = performance.now();
    const timestamp = Math.max(performance.now(), lastTimestamp + 1);
    lastTimestamp = timestamp;
    const offscreen = new OffscreenCanvas(
      message.bitmap.width,
      message.bitmap.height,
    );
    offscreen.getContext("2d").drawImage(message.bitmap, 0, 0);
    const result = landmarker.detectForVideo(offscreen, timestamp);
    self.postMessage({
      type: "debug",
      message: `detected ${result.faceLandmarks?.length ?? 0}`,
    });
    offscreen.width = offscreen.height = 1;
    if (!result.faceLandmarks?.length) {
      self.postMessage({
        type: "debug",
        message: `no face ${message.bitmap.width}x${message.bitmap.height} ts=${Math.round(timestamp)}`,
      });
    }
    const faces = (result.faceLandmarks ?? []).map((landmarks, i) => ({
      landmarks,
      blendshapes: result.faceBlendshapes?.[i]?.categories ?? null,
    }));
    message.bitmap.close();
    self.postMessage({
      type: "result",
      faces,
      inferenceMs: performance.now() - started,
    });
  } catch (error) {
    self.postMessage({ type: "error", error: String(error?.message ?? error) });
  }
};
