'use strict';

// Subtitle looks the user can choose from. Colors are hex, sizes are CapCut
// text sizes (roughly points at 1080p), positionY is -1 (bottom) .. 1 (top).
const STYLES = [
  { id: 'clean', name: '깔끔 흰 글씨', color: '#FFFFFF', size: 8, bold: true, strokeColor: '#000000', strokeWidth: 0.06, bgColor: null, bgAlpha: 0, positionY: -0.75 },
  { id: 'box', name: '검은 상자', color: '#FFFFFF', size: 7, bold: false, strokeColor: null, strokeWidth: 0, bgColor: '#000000', bgAlpha: 0.65, positionY: -0.75 },
  { id: 'yellow', name: '노란 강조', color: '#FFE14D', size: 9, bold: true, strokeColor: '#1A1A1A', strokeWidth: 0.08, bgColor: null, bgAlpha: 0, positionY: -0.7 },
  { id: 'center', name: '가운데 큰 글씨', color: '#FFFFFF', size: 12, bold: true, strokeColor: '#000000', strokeWidth: 0.08, bgColor: null, bgAlpha: 0, positionY: 0 },
  { id: 'soft', name: '부드러운 반투명', color: '#222222', size: 7, bold: false, strokeColor: null, strokeWidth: 0, bgColor: '#FFFFFF', bgAlpha: 0.8, positionY: -0.78 },
];

const getStyle = (id) => STYLES.find((s) => s.id === id) || STYLES[0];

function hexToRgb01(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

module.exports = { STYLES, getStyle, hexToRgb01 };
