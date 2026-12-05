const { docker } = require('./deploy');

// Keep the images of the newest `keep` versions per project, plus the live one. Older images are
// deleted from disk; the version stays in history with its logs, marked "image removed".
const pruneProjectImages = async ({ deploymentsCol, projectId, keep, log }) => {
  try {
    const docs = await deploymentsCol()
      .find({ projectId, imageTag: { $type: 'string' } })
      .sort({ createdAt: -1 })
      .toArray();

    const kept = docs.filter((d, i) => i < keep || d.status === 'running');
    const keptTags = new Set(kept.map(d => d.imageTag));
    let removed = 0;

    for (const d of docs) {
      if (keptTags.has(d.imageTag)) continue;
      try {
        await docker.getImage(d.imageTag).remove();
      } catch (err) {
        if (err.statusCode === 409) continue; // a container still uses it; try again next deploy
        if (err.statusCode !== 404) {
          log(`Could not remove image ${d.imageTag}: ${err.message}`);
          continue;
        }
      }
      await deploymentsCol().updateOne(
        { _id: d._id },
        { $set: { imageRemoved: true }, $unset: { imageTag: '' } }
      );
      removed++;
    }

    // Layers left behind by builds
    await docker.pruneImages({ filters: { dangling: { true: true } } }).catch(() => {});
    return removed;
  } catch (err) {
    log(`Warning: image cleanup skipped: ${err.message}`);
    return 0;
  }
};

module.exports = { pruneProjectImages };