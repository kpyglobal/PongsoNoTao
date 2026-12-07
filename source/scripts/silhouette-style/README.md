# Album-slot silhouette styles

Deterministic silhouettes for un-photographed / locked album slots in
*Pongso no Tao*. No generative models. Dependencies: Python 3, numpy, Pillow, scipy.

Larry picked **poster**, then asked for a softer take: a little blurrier, a
slight mosaic, but not heavily pixelated. That is **poster-soft**.
Recommended strength for the batch: **medium**.

```bash
# one image (ink, wash, poster, or poster-soft)
python3 make_silhouette.py INPUT.webp poster-soft OUTPUT.png --strength medium

# all three base variants
python3 make_silhouette.py INPUT.webp --all --outdir DIR --id ps_p02

# base overview (ink / wash / poster)
python3 make_silhouette.py --overview _overview.png \
    --ids ps_p02,ps_p09,ps_p14 \
    --photos /path/to/public/assets/cards/photos \
    --outdir .

# poster-soft comparison (original | poster | light | medium | heavy)
python3 make_silhouette.py --overview-poster-soft _overview_poster_soft.png \
    --ids ps_p02,ps_p09,ps_p14 \
    --photos /path/to/public/assets/cards/photos \
    --outdir .
```

Variants: `ink` (a), `wash` (b), `poster` (c), `poster-soft` (d).
`--strength` applies only to poster-soft: `light`, `medium`, or `heavy`.

poster-soft pipeline (deterministic): posterize first, gaussian blur,
box-downsample / bilinear-upsample mosaic blended with the blur, then
the same paper grain as poster.

| strength | blur σ | block | mosaic blend |
|----------|--------|-------|--------------|
| light    | 2.2    | 6 px  | 0.28         |
| medium   | 3.8    | 8 px  | 0.40         |
| heavy    | 6.0    | 12 px | 0.50         |

Art PNGs have no lettering and no people. Only the overview sheets are labelled.
Paper is RGB 253,251,247. Ink is #3B2A20.
