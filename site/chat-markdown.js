"use strict";
window.PaperClawMarkdown = (() => {
  const parser = window.markdownit({html:false});
  const delimiters = [
    ["\\[", "\\]", true], ["\\(", "\\)", false],
    ["$$", "$$", true], ["$", "$", false]
  ];

  parser.validateLink = value => {
    try {
      const url = new URL(value);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  };
  parser.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
    return renderer.renderToken(tokens,index,options);
  };
  parser.renderer.rules.image = (tokens, index) => parser.utils.escapeHtml(tokens[index].content);

  parser.inline.ruler.before("escape", "paper-math", (state, silent) => {
    const found = delimiters.find(([open]) => state.src.startsWith(open,state.pos));
    if (!found) return false;
    const [open, close, display] = found;
    const start = state.pos + open.length;
    const end = state.src.indexOf(close,start);
    if (end <= start || end + close.length > state.posMax || end - start > 3000) return false;
    const content = state.src.slice(start,end);
    if (open === "$" && (/^\s|\s$|\n/.test(content) || /\d/.test(state.src[end+1] || ""))) return false;
    if (!silent) {
      const token = state.push("paper-math","",0);
      token.content = content;
      token.meta = {display, raw:open+content+close};
    }
    state.pos = end + close.length;
    return true;
  });
  parser.renderer.rules["paper-math"] = (tokens,index) => {
    const token = tokens[index];
    try {
      const math = window.katex.renderToString(token.content, {
        output:"mathml", displayMode:token.meta.display, trust:false, maxSize:6, maxExpand:200
      });
      return token.meta.display ? '<span class="chat-display-math">' + math + '</span>' : math;
    } catch {
      return parser.utils.escapeHtml(token.meta.raw);
    }
  };

  return Object.freeze({render:source => parser.render(source)});
})();
