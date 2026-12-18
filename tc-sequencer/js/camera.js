// camera.js — framing maths for "zoom to each step" (pure functions, unit-tested).
// The camera keeps a chosen viewing angle; only its position (or ortho scale) changes so the
// step's bounding box fits the view at the chosen distance. One camera move, no snap-and-ease.

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const norm = (v) => { const l = len(v); return l > 1e-9 ? { x: v.x / l, y: v.y / l, z: v.z / l } : null; };

/** Rotate vector v by unit quaternion q. */
export function rotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** Unit vector the camera looks along, or null if the camera data doesn't say. */
export function cameraForward(cam) {
  if (!cam) return null;
  if (cam.forward) return norm(cam.forward);
  if (cam.lookAt && cam.position) { const f = norm(sub(cam.lookAt, cam.position)); if (f) return f; }
  if (cam.quaternion && Number.isFinite(cam.quaternion.w)) return norm(rotate(cam.quaternion, { x: 0, y: 0, z: -1 })); // cameras look down local -Z
  return null;
}

/** Combined bounding box of boxes [{min,max}] -> {center, radius}. */
export function boxSphere(boxes) {
  let min = null, max = null;
  for (const b of boxes) {
    if (!b || !b.min || !b.max) continue;
    min = min ? { x: Math.min(min.x, b.min.x), y: Math.min(min.y, b.min.y), z: Math.min(min.z, b.min.z) } : { ...b.min };
    max = max ? { x: Math.max(max.x, b.max.x), y: Math.max(max.y, b.max.y), z: Math.max(max.z, b.max.z) } : { ...b.max };
  }
  if (!min) return null;
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  return { center, radius: Math.max(len(sub(max, min)) / 2, 0.25) };
}

/**
 * Camera that looks at the sphere from the given angle.
 * factor 1 = sphere just fits the view; 2 = twice as far away (step about half the size on screen).
 */
export function frameCamera(angle, forward, sphere, factor = 1) {
  const fov = ((angle.fieldOfView || 60) * Math.PI) / 180;
  const fitDist = sphere.radius / Math.sin(fov / 2);
  const ortho = angle.projectionType === "ortho";
  const dist = ortho ? Math.max(fitDist, sphere.radius * 4) * Math.max(factor, 1) : fitDist * factor;
  const c = sphere.center;
  const next = {
    position: { x: c.x - forward.x * dist, y: c.y - forward.y * dist, z: c.z - forward.z * dist },
    projectionType: angle.projectionType || "perspective",
  };
  if (angle.quaternion) next.quaternion = { ...angle.quaternion };
  if (Number.isFinite(angle.pitch)) next.pitch = angle.pitch;
  if (Number.isFinite(angle.yaw)) next.yaw = angle.yaw;
  if (angle.fieldOfView) next.fieldOfView = angle.fieldOfView;
  if (angle.lookAt || angle.usesLookAt) next.lookAt = { ...c };
  if (angle.upDirection) next.upDirection = { ...angle.upDirection };
  if (ortho) next.orthoSize = 2 * sphere.radius * factor * 1.1;
  return next;
}

/** The parts of a camera that define its angle (what "Save current angle" keeps). */
export function angleOf(cam) {
  if (!cam) return null;
  const a = { projectionType: cam.projectionType || "perspective" };
  for (const k of ["quaternion", "pitch", "yaw", "fieldOfView", "upDirection"]) if (cam[k] !== undefined) a[k] = cam[k];
  const f = cameraForward(cam);
  if (f) a.forward = f;
  if (cam.lookAt) a.usesLookAt = true;
  return a;
}
