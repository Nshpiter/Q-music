// 仅由模拟器测试入口引用，真机使用仓库根目录的 index.js。
import '../../index'
import React, { useEffect } from 'react'
import { AppRegistry, NativeModules } from 'react-native'
import { Buffer } from 'buffer'
import FS from 'react-native-fs'
import TrackPlayer, { State } from 'react-native-track-player'
import { setNavActiveId } from '@/core/common'
import { buildLocalMusicInfoByFilePath } from '@/screens/Home/Views/Mylist/MyList/listAction'
import { getCurrentTrack } from '@/plugins/player/playList'
import { playAllFromPage } from '@/core/player/selection'
import { play, pause, playNext, stop } from '@/core/player/player'
import { setCurrentTime } from '@/plugins/player'
import { setLyric, play as playLyric, useLrcPlay, pause as pauseLyric } from '@/plugins/lyric'
import { getBootLog } from '@/utils/bootLog'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const diagnosticPath = FS.DocumentDirectoryPath + '/ios-smoke-progress.txt'
const mark = step => FS.writeFile(diagnosticPath, step + '\n' + getBootLog())
const startupTrace = setInterval(() => { void mark('waiting for mounted home') }, 2000)
async function until(check, description) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await wait(100)
  }
  throw new Error(description)
}

function wav() {
  const bytes = 8 * 8000 * 2
  const data = Buffer.alloc(44 + bytes)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + bytes, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(16000, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(bytes, 40)
  return data.toString('base64')
}

let observedLyric = ''
async function waitForSong(song, staleSong) {
  try {
    await until(async() => {
      const track = await getCurrentTrack()
      const state = await TrackPlayer.getState()
      if (staleSong && track?.musicId === staleSong.id && state === State.Playing) throw new Error('恢复时播放了上一首')
      return track?.musicId === song.id && state === State.Playing
    }, '无法播放或切换至 ' + song.name)
  } catch (error) {
    const current = await getCurrentTrack()
    throw new Error(String(error) + ' state=' + await TrackPlayer.getState() + ' current=' + current?.title + ' queue=' + (await TrackPlayer.getQueue()).length)
  }
}
async function exerciseClient() {
  await until(() => !!commonState.componentIds.home, '首页组件未完成挂载')
  clearInterval(startupTrace)
  await mark('native modules and settings')
  const text = '音乐🎵'
  if (Buffer.from(Buffer.from(text).toString('base64'), 'base64').toString() !== text) throw new Error('UTF-8 / base64 round trip failed')
  if (!NativeModules.MusicRecognitionModule?.captureSignature || !NativeModules.LyricFontModule?.load) throw new Error('Missing recognition or lyric font native module')
  setNavActiveId('nav_love')
  await wait(200)
  setNavActiveId('nav_setting')
  const sample = wav()
  const songs = []
  for (const name of ['第一首 sample.wav', '第二首 sample.wav', '第三首 sample.wav']) {
    const path = FS.DocumentDirectoryPath + '/' + name
    await FS.writeFile(path, sample, 'base64')
    songs.push(buildLocalMusicInfoByFilePath({ path, name }))
  }
  await playAllFromPage('ios-local-playback', songs, true)
  await mark('playing first track')
  await waitForSong(songs[0])
  await mark('pause while selecting second track, then resume')
  await playNext()
  await pause()
  if (playerState.playMusicInfo.musicInfo?.id !== songs[1].id || (await getCurrentTrack())?.musicId !== songs[0].id) throw new Error('未进入选中第二首、原生仍保留第一首的状态')
  play()
  await waitForSong(songs[1], songs[0])
  const duration = await TrackPlayer.getDuration()
  await mark('duration ' + duration)
  if (Math.abs(duration - 8) > 0.1) throw new Error('音频时长单位有误 ' + duration)
  await setCurrentTime(2)
  await until(async() => (await TrackPlayer.getPosition()) >= 1.9, '原生音频 seek 未生效')
  setLyric('[00:00.00]第一行\n[00:02.00]第二行')
  playLyric((await TrackPlayer.getPosition()) * 1000)
  await until(() => observedLyric === '第二行', '播放器歌词未推进至第二行')
  await pause()
  pauseLyric()
  await until(async() => await TrackPlayer.getState() === State.Paused, '播放器未暂停')
  await mark('resume second track and let it end naturally')
  play()
  await waitForSong(songs[1])
  await setCurrentTime(7)
  await waitForSong(songs[2])
  await mark('stop third track and restart')
  await stop()
  await until(async() => await TrackPlayer.getState() === State.Paused && (await TrackPlayer.getPosition()) < 0.2, '显式停止未归零')
  play()
  await waitForSong(songs[2])
  await pause()
}

let exerciseStarted = false
function SmokeProbe({ children }) {
  const { text } = useLrcPlay()
  useEffect(() => { observedLyric = text }, [text])
  useEffect(() => {
    if (exerciseStarted) return
    exerciseStarted = true
    exerciseClient().then(() => 'ok', error => String(error?.stack ?? error))
      .then(result => FS.writeFile(FS.DocumentDirectoryPath + '/ios-smoke-result.txt', result))
  }, [])
  return <>{children}</>
}
AppRegistry.setWrapperComponentProvider(() => SmokeProbe)
