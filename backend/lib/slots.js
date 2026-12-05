// Slot "a" keeps the old container name, so projects deployed before this change keep working
const activeSlot = (p) => (p.activeSlot === 'b' && p.altPort ? 'b' : 'a');
const containerName = (p, slot) => (slot === 'b' ? `project-${p._id}-b` : `project-${p._id}`);
const activeName = (p) => containerName(p, activeSlot(p));
const allNames = (p) => [containerName(p, 'a'), containerName(p, 'b')];
const activePort = (p) => (activeSlot(p) === 'b' ? p.altPort : p.port);

module.exports = { activeSlot, containerName, activeName, allNames, activePort };