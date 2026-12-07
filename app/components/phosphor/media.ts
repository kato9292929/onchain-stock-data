/** The PHOSPHOR media, at the exact URLs of the spec. */
const higgs = (file: string, w: number) =>
  `https://images.higgs.ai/?default=1&output=webp&url=${encodeURIComponent(`https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/${file}`)}&w=${w}&q=85`;

export const MEDIA = {
  heroLoop: "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261204_052837_d9e45929-36e7-4080-b7ae-1d6e0b3612fc.mp4",
  heroPoster: higgs("hf_20261204_052643_7d69d62b-d00e-4d3d-b505-11c8a6880ff8.png", 1920),
  dive: "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261204_052900_326755b7-0208-470f-a280-cf6feb400b92.mp4",
  ret: "https://d2ol7oe51mr4n9.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/84e0f229-61cf-4457-a722-5f6e53f55f9d.mp4",
  crt: higgs("hf_20261204_052834_0c2266d6-ecd0-4214-9c0f-962ee0a75f91.png", 1920),
  posters: higgs("hf_20261204_052646_70e44779-a76d-4d71-8b3b-22a0ff0cc17d.png", 2048),
  pc: "https://cdn.jsdelivr.net/gh/MahumSamar/crt-dive-studio-model@v1/pc.glb",
} as const;
