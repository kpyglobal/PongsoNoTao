# S5 viewfinder status (all DRAFT)
- 2026-12-06: ALL DONE. 35 sets = shuangshi (day Twin Lions, parent of ps_p09 night) + 34 spots. Canvas 2048x860 RGBA PNG (not 2400x1000; generator limit), all layers same size.
- 3-layer (far opaque, mid, near): all except below. ps_p08 and ps_p19: layer_near.png exists but is fully transparent (isolated rock stays in mid).
- Single layer (layer_single.png, also layer_far.png): ps_u1, ps_u2, ps_u3.
- Night pairs share mid/near with the day set and swap far only (mid/near copied into the night folder): ps_p09 <- shuangshi, ps_p28 <- ps_p23, ps_p29 <- ps_p13. Preview applies night tint multiply (0.45,0.55,0.80) to mid/near; layers themselves are untinted, so tint at runtime.
- ps_nt3 (owl): far = dark foliage backdrop, mid = branch + owl, near = foreground leaves/branch parts from depth split.
- Overpaint: mid is filled under near objects (shift/inpaint, or clean-plate for ps_p27 boats); verified by +-5% near / +-2.5% mid shift test (check.py). Edge: layers are edge-to-edge, so the viewfinder should scale moving layers >= 1.06 (3% per side).
- Overview: _overview.png. Per-spot _parallax_test.png (far 0, mid +-2.5%, near +-5%).
- Rebuild: config.json holds per-spot params; pipeline.py / run_batch.py / build_night.py / under.py / check.py.
- 2026-12-06 (later): ps_p28 far regenerated from ps_p23 far (night repaint), horizon warped 445→420. Mid/near unchanged copies of ps_p23. Big foreground ship from the original night watercolor is not in any layer. Preview retinted; _parallax_test.png added.
