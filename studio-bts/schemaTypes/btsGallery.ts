import {defineArrayMember, defineField, defineType} from 'sanity'
import {ImagesIcon} from '@sanity/icons/Images'
import {orderRankField, orderRankOrdering} from '@sanity/orderable-document-list'

/** Each cluster on the page holds at most this many (keep in step with
    MAX_ITEMS in the site's src/lib/bts-model.ts). */
const MAX_ITEMS = 30

export const btsGallery = defineType({
  name: 'btsGallery',
  title: 'Gallery',
  type: 'document',
  icon: ImagesIcon,
  orderings: [orderRankOrdering],
  fields: [
    orderRankField({type: 'btsGallery'}),
    defineField({
      name: 'title',
      title: 'Name',
      type: 'string',
      description: 'Shown on the gallery’s button on the page, e.g. "Live shows".',
      validation: (rule) => rule.required().max(24),
    }),
    defineField({
      name: 'slug',
      title: 'Web address',
      type: 'slug',
      description: 'Used in the page link (dijiofficial.com/bts?g=live-shows). Click Generate.',
      options: {source: 'title', maxLength: 40},
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'items',
      title: 'Photos and videos',
      type: 'array',
      description: `Up to ${MAX_ITEMS}. Drag to reorder. Drop several photos at once to add them all. A gallery that’s all videos opens them full screen; a mix plays them in place.`,
      of: [defineArrayMember({type: 'btsImage'}), defineArrayMember({type: 'btsVideo'})],
      options: {layout: 'grid'},
      validation: (rule) => rule.max(MAX_ITEMS).error(`A gallery can hold up to ${MAX_ITEMS}. Remove some, or start another gallery.`),
    }),
    defineField({
      name: 'hidden',
      title: 'Hide from the page',
      type: 'boolean',
      description: 'Keep working on it without it showing. Galleries with nothing in them are hidden automatically.',
      initialValue: false,
    }),
  ],
  preview: {
    select: {title: 'title', items: 'items', hidden: 'hidden', media: 'items.0'},
    prepare: ({title, items, hidden, media}) => {
      const n = Array.isArray(items) ? items.length : 0
      return {
        title: title || 'Untitled gallery',
        subtitle: `${hidden ? 'Hidden · ' : ''}${n} item${n === 1 ? '' : 's'}`,
        media: media?._type === 'btsImage' ? media : ImagesIcon,
      }
    },
  },
})
