"use strict";

const LISTS = [
  { key: "phrases", kind: "phrases", list: "blacklist" },
  { key: "whitelist", kind: "phrases", list: "whitelist" },
  { key: "blockedChannels", kind: "channels", list: "blacklist" },
  { key: "allowedChannels", kind: "channels", list: "whitelist" },
  { key: "blockedCategories", kind: "categories", list: "blacklist" },
  { key: "allowedCategories", kind: "categories", list: "whitelist" },
];

const HEADINGS = { blacklist: "Block", whitelist: "Always show" };
const PLACEHOLDERS = { phrases: "Phrases, separated by commas", channels: "Channel name or @handle" };
const CATEGORIES = [
  "Autos & Vehicles", "Comedy", "Education", "Entertainment", "Film & Animation", "Gaming",
  "Howto & Style", "Music", "News & Politics", "Nonprofits & Activism", "People & Blogs",
  "Pets & Animals", "Science & Technology", "Sports", "Travel & Events",
];

async function getTags(key) {
  return (await storage.get(key))[key] ?? [];
}

async function addTags(key, newTags) {
  const tags = await getTags(key);
  const known = new Set(tags.map((tag) => tag.toLowerCase()));
  const added = [...new Set(newTags)].filter((tag) => !known.has(tag.toLowerCase()));
  if (added.length) await storage.set({ [key]: [...tags, ...added] });
  return added;
}

// A channel name can contain a comma, so only phrases are split.
function readTags(kind, text) {
  const parts = kind === "phrases" ? text.toLowerCase().split(",") : [text];
  return parts.map((part) => part.trim()).filter(Boolean);
}

function buildList(config) {
  const { key, kind, list } = config;
  const section = $("list-template").content.cloneNode(true).firstElementChild;
  const [heading, form, message, chips] = section.children;
  const [input, select] = form.children;
  heading.textContent = HEADINGS[list];
  section.classList.add(list);
  select.append(...CATEGORIES.map((name) => make("option", name)));
  if (kind === "categories") input.remove();
  else select.remove();
  const field = kind === "categories" ? select : input;
  field.ariaLabel = `${HEADINGS[list]}: ${kind}`;
  if (kind !== "categories") field.placeholder = PLACEHOLDERS[kind];

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const newTags = readTags(kind, field.value);
    if (!newTags.length) return;
    field.value = "";
    const added = await addTags(key, newTags);
    message.textContent = added.length ? "" : "Already in this list.";
  });

  async function deleteTag(tag) {
    await storage.set({ [key]: (await getTags(key)).filter((t) => t !== tag) });
    const onclick = () => {
      message.textContent = "";
      addTags(key, [tag]);
    };
    message.replaceChildren(`Deleted "${tag}". `, make("button", "Undo", { className: "quiet", onclick }));
    field.focus();
  }

  config.render = (stored, videos) => {
    const tags = [...(stored[key] ?? [])].sort((a, b) => a.localeCompare(b));
    const items = tags.map((tag) => {
      const count = videos.filter((v) => v.list === list && hasTag(v, { kind, tag })).length;
      const open = make("button", tag, {
        className: "tag",
        title: "Show these videos in the global log",
        onclick: () => showLog(list, { kind, tag }),
      });
      open.append(make("span", count));
      const remove = make("button", "", {
        className: "delete",
        title: "Delete",
        ariaLabel: `Delete ${tag}`,
        onclick: () => deleteTag(tag),
      });
      remove.append($("delete-icon").content.cloneNode(true));
      const item = make("li", "");
      item.append(open, remove);
      return item;
    });
    chips.replaceChildren(...items);
    if (kind !== "categories") return;
    // A category in one of the two lists is not available in the dropdowns.
    const used = [...(stored.blockedCategories ?? []), ...(stored.allowedCategories ?? [])];
    for (const option of select.options) option.hidden = !option.value || used.includes(option.value);
    if (used.includes(select.value)) select.value = "";
  };
  document.querySelector(`[data-lists="${kind}"]`).append(section);
}
