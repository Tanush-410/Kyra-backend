// A stand-in for the OpenAI API so the whole mirror can be rehearsed without spending credit.
// Start it, then run the backend with OPENAI_BASE_URL=http://127.0.0.1:4010/v1.
// Text calls return three fixed outfits; image edits return the visitor tinted toward the first
// outfit colour after a realistic delay. Usage: node scripts/mock-openai.mjs [port=4010] [imageDelayMs=4000]
import http from 'node:http';
import sharp from 'sharp';

const port = Number(process.argv[2]) || 4010;
const imageDelayMs = Number(process.argv[3]) || 4000;

// Every outfit is a top, bottom, shoes and accessory, each different, like the real designer's, so the
// kiosk's mix and match has three choices of each.
const DESIGN = {
  options: [
    ['Teal tailored', '#2A7F7A', 'Teal knit polo', ['Straight trousers', 'Off-white', '#F2EFE8'], ['Leather loafers', 'Navy', '#22304F'], ['Leather strap watch', 'Taupe', '#8F8273']],
    ['Navy classic', '#22304F', 'Navy oxford shirt', ['Pleated chinos', 'Taupe', '#8F8273'], ['White leather sneakers', 'Off-white', '#F2EFE8'], ['Woven leather belt', 'Navy', '#22304F']],
    ['Plum evening', '#7A4A6E', 'Plum silk shirt', ['Tailored trousers', 'Charcoal', '#33383F'], ['Suede chelsea boots', 'Taupe', '#8F8273'], ['Silver chain bracelet', 'Grey', '#8C8C8C']]
  ].map(([title, hex, name, bottom, shoes, accessory]) => ({
    title,
    summary: `${name} with ${bottom[0].toLowerCase()} (mock design).`,
    reasoning: 'Mock response: colours come from the visitor palette.',
    items: [
      { category: 'top', name, colorName: title.split(' ')[0], hex, fit: 'regular', material: 'cotton' },
      { category: 'bottom', name: bottom[0], colorName: bottom[1], hex: bottom[2], fit: 'straight', material: 'cotton' },
      { category: 'shoes', name: shoes[0], colorName: shoes[1], hex: shoes[2], fit: '', material: 'leather' },
      { category: 'accessory', name: accessory[0], colorName: accessory[1], hex: accessory[2], fit: '', material: 'leather' }
    ]
  }))
};

// Colour and fit analysis (lib/analysis.js): a palette for the undertone named in the prompt, so rehearsals
// show different colours for warm, cool and neutral visitors, plus guides and levers.
const PALETTES = {
  warm: [['Camel', '#C19A6B'], ['Olive', '#6B7036'], ['Terracotta', '#C8664A'], ['Mustard', '#C9A227'], ['Rust', '#A8471E']],
  cool: [['Navy', '#1B2A4A'], ['Cool grey', '#8E97A3'], ['Sapphire', '#1F4E9E'], ['Plum', '#5E2B5C'], ['Raspberry', '#B0285C']],
  neutral: [['Taupe', '#8F8273'], ['Dusty blue', '#6A88A8'], ['Teal', '#2A7F7A'], ['Soft plum', '#7A4A6E'], ['Rose', '#C27A86']],
  olive: [['Deep olive', '#7A8051'], ['Warm navy', '#3A4C6A'], ['Forest green', '#467758'], ['Rich plum', '#8D5873'], ['Burnt copper', '#AB5D32']]
};
function analysisFor(text) {
  const tone = /olive /.test(text) ? 'olive' : /cool undertone/.test(text) ? 'cool' : /warm undertone/.test(text) ? 'warm' : 'neutral';
  const roles = ['Core', 'Core', 'Supporting', 'Supporting', 'Accent'];
  const palette = PALETTES[tone].map(([name, hex], i) => ({ name, hex, role: roles[i], reason: `Mock: ${name.toLowerCase()} suits a ${tone} undertone.` }));
  const [c1, c2, s1, , a] = palette.map((c) => c.name);
  const guide = (piece, colour) => ({ title: `Mock ${piece.toLowerCase()}`, piece, tip: `A ${piece.toLowerCase()} in ${colour} suits this part (mock answer).` });
  const lever = (category, title, colour) => ({ category, title, colour, tip: `Mock tip: ${title.toLowerCase()} in ${colour}.` });
  return {
    palette,
    guides: { shoulders: guide('Wrap top', s1), bust: guide('V-neck blouse', c1), waist: guide('Belted trousers', c2), hips: guide('Straight jeans', c1), legs: guide('High-rise trousers', c1) },
    levers: [lever('Bottoms', 'High-rise trousers', c1), lever('Tops', 'V-neck top', s1), lever('Accessories', 'Long pendant', a)]
  };
}

// Rate and changes: a fixed rating with three changes (shoes, hair, jewellery).
const RATING = {
  score: 7,
  summary: 'Clean lines and a calm palette (mock rating).',
  changes: [
    { category: 'shoes', name: 'White Kitten Heels', hex: '#F2EFE8', why: 'Modern edge in off-white | Elevates the look with structure', tags: [{ label: 'Material', value: 'Natural PU' }, { label: 'Type', value: 'Slingback' }, { label: 'Fastening', value: 'Buckle' }], points: 1 },
    { category: 'hair', name: 'Soft Wave Lob', hex: '#3B2A20', why: 'Adds soft movement | Frames the neckline', tags: [{ label: 'Length', value: 'Collarbone' }, { label: 'Texture', value: 'Loose waves' }], points: 1 },
    { category: 'accessory', name: 'Lapis Link Necklace', hex: '#C9A227', why: 'Rich lapis tones in gold | Timeless sophistication', tags: [{ label: 'Material', value: 'Gold-tone brass' }, { label: 'Stone', value: 'Lapis lazuli' }, { label: 'Closure', value: 'Box clasp' }], points: 0.6 }
  ]
};

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks);

    if (req.url.endsWith('/responses')) {
      const text = JSON.parse(raw.toString()).input?.[0]?.content?.[0]?.text || '';
      const output = text.startsWith('Colour and fit analysis') ? analysisFor(text) : text.includes('Rate only the outfit') ? RATING : text.includes('Design') ? DESIGN : { usable: true, personCount: 1, singleProminentPerson: true, fullBodyVisible: true, faceVisible: true, samePerson: true, score: 0.9 };
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return send(res, 200, { output_text: JSON.stringify(output) });
    }

    if (req.url.endsWith('/images/edits')) {
      const form = await new Request('http://mock', { method: 'POST', headers: req.headers, body: raw }).formData();
      const image = Buffer.from(await form.get('image[]').arrayBuffer());
      const hex = /#[0-9A-Fa-f]{6}/.exec(form.get('prompt') || '')?.[0] || '#2A7F7A';
      const delay = form.get('quality') === 'low' ? imageDelayMs / 3 : imageDelayMs;
      await new Promise((resolve) => setTimeout(resolve, delay));
      const tinted = await sharp(image).tint(hex).png().toBuffer();
      return send(res, 200, { data: [{ b64_json: tinted.toString('base64') }] });
    }

    // Product photos: a plain garment shape in the piece's colour on a transparent background.
    if (req.url.endsWith('/images/generations')) {
      const prompt = JSON.parse(raw.toString()).prompt || '';
      const hex = /#[0-9A-Fa-f]{6}/.exec(prompt)?.[0] || '#8A8A8A';
      const shape = /pair of shoes/.test(prompt)
        ? '<path d="M180 620 h300 l40 -90 h260 v160 H180 z"/>'
        : /bottoms/.test(prompt)
          ? '<path d="M330 180 h360 l60 700 h-170 l-70 -480 l-70 480 h-170 z"/>'
          : '<path d="M330 200 l120 -40 q62 60 124 0 l120 40 l140 160 l-100 80 l-60 -60 v480 H350 V380 l-60 60 l-100 -80 z"/>';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g fill="${hex}" stroke="#00000033" stroke-width="6">${shape}</g></svg>`;
      await new Promise((resolve) => setTimeout(resolve, imageDelayMs / 4));
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      return send(res, 200, { data: [{ b64_json: png.toString('base64') }] });
    }

    send(res, 404, { error: { message: `mock does not handle ${req.url}` } });
  })
  .listen(port, '127.0.0.1', () => console.log(`Mock OpenAI on http://127.0.0.1:${port}/v1 (image delay ${imageDelayMs} ms)`));
