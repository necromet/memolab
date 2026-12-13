import { Extension } from '@tiptap/core';
import { markInputRule, textblockTypeInputRule } from '@tiptap/core';

/**
 * Extra markdown input rules for Notes.
 *
 * StarterKit already provides:
 *   # / ## / ### headings · - or * bullets · 1. numbered
 *   > blockquote · ``` code block · --- divider
 *   **bold** · *italic* · ~~strike~~ · `code`
 *
 * TaskItem provides `[] ` checkboxes.
 * This extension adds highlight + underline markdown and reinforces headings.
 */
export const MarkdownInputRules = Extension.create({
  name: 'markdownInputRules',

  addInputRules() {
    const rules = [];
    const marks = this.editor?.schema?.marks;
    const nodes = this.editor?.schema?.nodes;

    if (marks?.highlight) {
      rules.push(
        markInputRule({
          find: /(?:^|\s)(==([^=]+)==)$/,
          type: marks.highlight,
          getAttributes: () => ({}),
        })
      );
    }

    if (marks?.underline) {
      rules.push(
        markInputRule({
          find: /(?:^|\s)(__([^_]+)__)$/,
          type: marks.underline,
          getAttributes: () => ({}),
        })
      );
    }

    if (nodes?.heading) {
      rules.push(
        textblockTypeInputRule({
          find: /^#(\s)$/,
          type: nodes.heading,
          getAttributes: () => ({ level: 1 }),
        }),
        textblockTypeInputRule({
          find: /^##(\s)$/,
          type: nodes.heading,
          getAttributes: () => ({ level: 2 }),
        }),
        textblockTypeInputRule({
          find: /^###(\s)$/,
          type: nodes.heading,
          getAttributes: () => ({ level: 3 }),
        })
      );
    }

    return rules;
  },
});
