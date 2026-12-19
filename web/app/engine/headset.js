// What the telephone shows with its screen off, and the buttons of a headset. The app plays a silent sound along
// with its own for this; here the music is a media element already, so telling its name is enough.

/**
 * @param {Pick<import('../../../src/players/player.js').Player, 'pause' | 'resume' | 'skip'>} player
 * @param {(albumId: string) => { title: string, artist: string, cover: string | null } | undefined} albumOf
 */
export function headset(player, albumOf) {
  const { mediaSession } = navigator
  const on = {
    play: () => void player.resume(),
    pause: () => void player.pause(),
    nexttrack: () => void player.skip(1),
    previoustrack: () => void player.skip(-1)
  }
  for (const [what, then] of Object.entries(on)) mediaSession?.setActionHandler(/** @type {MediaSessionAction} */ (what), then)
  return {
    on,
    /** @param {import('../../../src/players/player.js').Now} now */
    async tell({ playing, albumId, trackId }) {
      if (!mediaSession) return
      mediaSession.playbackState = playing ? 'playing' : albumId ? 'paused' : 'none'
      const album = albumId && albumOf(albumId)
      if (!album || !trackId) return
      /** @type {{ id: string, title: string }[]} */
      const tracks = await fetch(`/api/tracks/${albumId}`).then((res) => res.json(), () => [])
      const title = tracks.find((t) => t.id === trackId)?.title ?? album.title
      mediaSession.metadata = new MediaMetadata({ title, artist: album.artist, album: album.title, artwork: album.cover ? [{ src: album.cover, sizes: '900x900', type: 'image/webp' }] : [] })
    }
  }
}
