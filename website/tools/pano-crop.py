import sys, numpy as np
from PIL import Image
def persp(src, out, yaw, pitch=0, fov=75, W=1600, H=1000):
    im = np.asarray(Image.open(src).convert('RGB')); h, w, _ = im.shape
    f = (W/2)/np.tan(np.radians(fov)/2)
    xs, ys = np.meshgrid(np.arange(W)-W/2+.5, np.arange(H)-H/2+.5)
    d = np.stack([xs, -ys, np.full_like(xs, f)], -1); d /= np.linalg.norm(d, axis=-1, keepdims=True)
    p = np.radians(pitch); y = np.radians(yaw)
    x1 = d[...,0]; y1 = d[...,1]*np.cos(p) + d[...,2]*np.sin(p); z1 = -d[...,1]*np.sin(p) + d[...,2]*np.cos(p)
    x2 = x1*np.cos(y) + z1*np.sin(y); z2 = -x1*np.sin(y) + z1*np.cos(y)
    lon = np.arctan2(x2, z2); lat = np.arcsin(np.clip(y1, -1, 1))
    u = ((lon/(2*np.pi)+.5)*w).astype(int) % w; v = np.clip(((.5-lat/np.pi)*h).astype(int), 0, h-1)
    Image.fromarray(im[v, u]).save(out, quality=88)
if __name__ == '__main__':
    src, out, yaw = sys.argv[1], sys.argv[2], float(sys.argv[3])
    persp(src, out, yaw, float(sys.argv[4]) if len(sys.argv)>4 else -5)
