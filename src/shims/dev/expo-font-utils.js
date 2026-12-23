// expo-font's renderToImageAsync, which has no web version. Icons given to a native tab bar or a map marker are images made
// from an icon font with it; here a canvas draws them.
const SCALE = 3;

// expo-font passes processColor's number, 0xAARRGGBB.
const css = (color) => (typeof color === "number" ? `rgba(${(color >>> 16) & 255},${(color >>> 8) & 255},${color & 255},${(color >>> 24) / 255})` : color || "black");

exports.__esModule = true;
exports.default = {
  async renderToImageAsync(glyphs, { fontFamily, size = 24, lineHeight = size, color } = {}) {
    const font = `${size}px "${fontFamily}"`;
    await document.fonts.load(font, glyphs);
    const canvas = document.createElement("canvas");
    const draw = canvas.getContext("2d");
    draw.font = font;
    const width = Math.ceil(draw.measureText(glyphs).width);
    const height = Math.ceil(lineHeight);
    canvas.width = width * SCALE;
    canvas.height = height * SCALE;
    draw.scale(SCALE, SCALE);
    draw.font = font;
    draw.textBaseline = "middle";
    draw.fillStyle = css(color);
    draw.fillText(glyphs, 0, height / 2);
    return { uri: canvas.toDataURL(), width, height, scale: SCALE };
  },
};
