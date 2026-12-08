import { describe, expect, it } from 'vitest'
import { parseProseAudioMarkdown, type ProseDoc } from '@solo-rpg/shared'
import { proseDocToMarkdown } from '../src/vault/proseMarkdown.js'

describe('proseDocToMarkdown', () => {
  it('převede nadpisy, značky, seznamy, citaci a obrázky s rozložením', () => {
    const doc: ProseDoc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Kapitola první' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Byla ' },
            { type: 'text', text: 'temná ', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'noc', marks: [{ type: 'italic' }] },
            { type: 'text', text: '.' },
          ],
        },
        { type: 'image', attrs: { src: 'assets/abc.png', alt: 'Hrad', layout: 'left' } },
        { type: 'image', attrs: { src: 'assets/full.jpg', layout: 'full' } },
        { type: 'image', attrs: { src: 'assets/missing.png' } },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Citát' }] }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'první' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'druhý' }] }] },
          ],
        },
        { type: 'horizontalRule' },
      ],
    }
    const md = proseDocToMarkdown(doc, src => (src.includes('missing') ? null : src.replace('assets/', 'illustrations/')))
    expect(md).toBe(
      [
        '# Kapitola první',
        '',
        'Byla **temná** *noc*.',
        '',
        '![Hrad](illustrations/abc.png) <!-- layout="left" -->',
        '',
        '![](illustrations/full.jpg)',
        '',
        '> Citát',
        '',
        '- první',
        '- druhý',
        '',
        '---',
        '',
      ].join('\n')
    )
  })

  it('prázdný dokument dá prázdný řetězec', () => {
    expect(proseDocToMarkdown({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe('\n')
    expect(proseDocToMarkdown({ type: 'doc' })).toBe('')
  })

  it('zvuk zapíše jako vložení s druhem a úsekem v komentáři; zpět se načte stejně, bez resolveru se vynechá', () => {
    const audio = { src: 'assets/příběh 1.mp3', kind: 'ambient', title: 'Déšť [noc]', start: 12.5, end: 80 } as const
    const doc: ProseDoc = { type: 'doc', content: [{ type: 'audio', attrs: audio }, { type: 'audio', attrs: { src: 'assets/b.mp3', kind: 'narration', title: '', start: null, end: null } }] }
    const markdown = proseDocToMarkdown(doc)
    expect(markdown).toBe('![🔊 Déšť  noc](assets/p%C5%99%C3%ADb%C4%9Bh%201.mp3) <!-- sound kind="ambient" start="12.5" end="80" -->\n\n![🔊](assets/b.mp3) <!-- sound kind="narration" -->\n')
    expect(markdown.trim().split('\n\n').map(parseProseAudioMarkdown)).toEqual([
      { ...audio, title: 'Déšť  noc' },
      { src: 'assets/b.mp3', kind: 'narration', title: '', start: null, end: null },
    ])
    expect(parseProseAudioMarkdown('![obrázek](assets/a.png)')).toBeNull()
    expect(proseDocToMarkdown(doc, () => null)).toBe('')
  })

  it('hudba si druh zachová, neznámý druh se načte jako namluvený příběh', () => {
    const music = { src: 'assets/m.mp3', kind: 'music', title: 'Bitva', start: null, end: null } as const
    const markdown = proseDocToMarkdown({ type: 'doc', content: [{ type: 'audio', attrs: music }] })
    expect(markdown).toBe('![🔊 Bitva](assets/m.mp3) <!-- sound kind="music" -->\n')
    expect(parseProseAudioMarkdown(markdown)).toEqual(music)
    expect(parseProseAudioMarkdown('![🔊 X](assets/x.mp3) <!-- sound kind="jiny" -->')?.kind).toBe('narration')
  })
})
