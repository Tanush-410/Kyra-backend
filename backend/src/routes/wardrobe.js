import { readFileSync } from 'node:fs';
import { wardrobeFile } from '../lib/wardrobe.js';

// The wardrobe dataset's garment pictures (lib/wardrobe.js), for the kiosk's outfit pieces.
// GET /wardrobe/<ITEM_ID>.webp         the 768 px image
// GET /wardrobe/thumbs/<ITEM_ID>.webp  the 256 px thumbnail
// Public like product photos: they show only clothes. Only ids in the catalogue are served.

const FILE = /^([A-Z]_[A-Z]+_\d{3})\.webp$/;

export default async function wardrobeRoutes(app, { wardrobe }) {
  const send = (size) => async (request, reply) => {
    const match = FILE.exec(String(request.params.file || ''));
    const file = match ? wardrobeFile(wardrobe, match[1], size) : null;
    if (!file) {
      return reply.code(404).type('text/plain').send('Not found.');
    }
    return reply.type('image/webp').header('cache-control', 'public, max-age=86400').send(readFileSync(file));
  };
  app.get('/wardrobe/:file', send('image'));
  app.get('/wardrobe/thumbs/:file', send('thumb'));
}
