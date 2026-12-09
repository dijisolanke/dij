import {defineField, defineType} from 'sanity'
import {ImageIcon} from '@sanity/icons/Image'
import {PlayIcon} from '@sanity/icons/Play'

const alt = defineField({
  name: 'alt',
  title: 'Description',
  type: 'string',
  description:
    'What’s in it, in a few words, for people using screen readers (e.g. "Diji on stage at Village Underground").',
  validation: (rule) => rule.required().warning('Add a short description so everyone can enjoy it.'),
})

export const btsImage = defineType({
  name: 'btsImage',
  title: 'Photo',
  type: 'image',
  icon: ImageIcon,
  options: {hotspot: true},
  fields: [alt],
})

export const btsVideo = defineType({
  name: 'btsVideo',
  title: 'Video',
  type: 'object',
  icon: PlayIcon,
  fields: [
    defineField({
      name: 'video',
      title: 'Video',
      type: 'mux.video',
      description: 'Drop in a video file. It takes a minute or two to process before it shows on the site.',
      validation: (rule) => rule.required(),
    }),
    alt,
    defineField({
      name: 'poster',
      title: 'Cover image (optional)',
      type: 'image',
      options: {hotspot: true},
      description:
        'Shown before the video plays. Leave empty to use a frame from the video (choose which one from the video’s menu → Thumbnail).',
    }),
  ],
  preview: {
    select: {title: 'alt', media: 'poster'},
    prepare: ({title, media}) => ({title: title || 'Video', subtitle: 'Video', media: media ?? PlayIcon}),
  },
})
