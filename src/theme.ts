// A különböző képernyők azonos jelentésű állapotokat azonos színnel jelölik.
export const palette = {
  background:'#07111f', surface:'#101f32', elevated:'#1b2e46', line:'#2a3d54',
  text:'#f4f7fb', soft:'#bdc9d8', muted:'#a7bacd', ink:'#05201c',
  mint:'#5eead4', blue:'#7dd3fc', warn:'#fbbf24', red:'#fb7185', green:'#4ade80',
  dangerSurface:'#301e2b', dangerLine:'#613245', activeSurface:'#113538', activeLine:'#2a7775',
};
export const fonts = {
  regular:'SpaceGrotesk_400Regular', medium:'SpaceGrotesk_500Medium', bold:'SpaceGrotesk_600SemiBold',
};
export const spacing = {gap:8, group:10, card:14, page:16};
export const shape = {card:18, control:13, tap:44};
export const cardBase = {
  borderRadius:shape.card, backgroundColor:palette.surface, borderWidth:1,
  borderColor:palette.line, padding:spacing.card,
};
export const dangerBase = {backgroundColor:palette.dangerSurface, borderColor:palette.dangerLine};
export const activeBase = {backgroundColor:palette.activeSurface,borderColor:palette.activeLine};
export const controlBase = {borderRadius:shape.control, minHeight:shape.tap, borderWidth:1};
export const actionLabel = {
  fontFamily:fonts.bold, fontSize:13, lineHeight:18, flexShrink:1, textAlign:'center' as const,
};
