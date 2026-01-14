/*
=========================================================================================
|                        Trilium Generic Tagging Toolbar (v23)                           |
=========================================================================================
| Description:                                                                           |
| This script adds a toolbar for quickly applying tags (relations).                      |
|----------------------------------------------------------------------------------------|
| Quick Setup:                                                                           |
| 1. Place this code in a 'JS Frontend' note with the #widget label.                     |
| 2. Configure settings below. For direct access (fastest), set TAG_CONTAINER_NOTE_ID.   |
| 3. Create a template note and give it a unique label (e.g., #myTemplateWithTags).      |
| 4. Ensure the label in isEnabled() matches the template note's label.                  |
| 5. For context-aware tags, leave direct ID empty & use #availableTags containers.      |
| 6. Apply the template to notes where you want the toolbar to appear.                   |
=========================================================================================
*/

// --- SCRIPT CONFIGURATION ---
// IMPORTANT: Set this to your root note ID, or leave empty ("") to search entire tree
const TAG_HIERARCHY_ROOT_NOTE_ID = "j4kRQpetv88A"; // e.g., "j4kRQpetv88A"

// IMPORTANT: Set this to your tag container note ID for direct access
// If set, the script will use this note directly instead of searching for #availableTags
// To find the Note ID: right-click the tag container note and select "Copy Note ID"
const TAG_CONTAINER_NOTE_ID = "8FNBCsPFeKwa"; // e.g., "8FNBCsPFeKwa"

const TOOLBAR_TEMPLATE = `<style>
    .tagging-widget { display: flex; padding: 10px; border-top: 1px solid var(--main-border-color); align-items: center; contain: none; }
    .tagging-widget .widget-buttons { display: flex; }
    .tagging-widget .applied-tags { display: flex; flex: 1; margin-left: 10px; align-items: center; flex-flow: row wrap; gap: 5px; }
    .tagging-widget .dropdown.note-actions { position: relative; }
    .tagging-widget .dropdown-menu-up { bottom: 100%; top: auto !important; left: 0; right: auto; margin-bottom: 5px; min-height: 50px; max-height: 400px; overflow-y: auto; z-index: 9999; }
</style>
<div class="tagging-widget">
    <div class="widget-buttons">
      <div class="dropdown note-actions">
        <button type="button" title="Add Tags" class="icon-action bx bx-tag"></button>
        <div class="dropdown-menu dropdown-menu-up available-tags"></div>
      </div>
    </div>
    <div class="applied-tags"></div>
</div>`;

class TaggingToolbarWidget extends api.NoteContextAwareWidget {
    get position() { return 90; }
    get parentWidget() { return "center-pane"; }

    isEnabled() {
        // IMPORTANT: Change this to the label you chose for your template note!
        return super.isEnabled() && this.note.hasLabel("myTemplateWithTags") && !this.note.hasLabel("archived");
    }

    doRender() {
        this.$widget = $(TOOLBAR_TEMPLATE);
        this.$availableTags = this.$widget.find(".available-tags");
        this.$appliedTags = this.$widget.find(".applied-tags");

        this.$widget.find('.dropdown.note-actions button').click((e) => {
            e.stopPropagation();
            $(e.currentTarget).next('.dropdown-menu').toggleClass('show');
        });

        this.handleDocumentClick = (e) => {
            if (!$(e.target).closest('.tagging-widget').length) {
                this.$widget.find('.dropdown-menu').removeClass('show');
            }
        };
        $(document).on('click.taggingWidget', this.handleDocumentClick);

        return this.$widget;
    }

    async refreshWithNote(note) {
        await this.updateAvailableTags(note);
        await this.updateAppliedTags(note);
    }

    async updateAppliedTags(note) {
        this.$appliedTags.html("");
        const appliedTags = await api.runAsyncOnBackendWithManualTransactionHandling(
            async (noteId) => {
                const currentNote = await api.getNote(noteId);
                if (!currentNote) return [];
                return currentNote.getAttributes("relation", "tag").map(attribute => {
                    const tagNote = attribute.targetNote;
                    if (!tagNote) return null;
                    return { 
                        title: tagNote.title, 
                        iconClass: tagNote.getLabelValue("iconClass"), 
                        background: tagNote.getLabelValue("badgeBackground"), 
                        color: tagNote.getLabelValue("badgeColor") 
                    };
                }).filter(tag => !!tag);
            },
            [note.noteId]
        );
        appliedTags?.forEach(tag => {
            this.$appliedTags.append(
                $("<span />")
                    .addClass("badge badge-secondary")
                    .text(tag.title)
                    .css("background", tag.background)
                    .css("color", tag.color)
                    .prepend($("<i />").addClass(tag.iconClass).css("margin-right", "3px"))
            );
        });
    }

    async toggleTag(noteId, tagId) {
        const note = await api.getNote(noteId);
        const tagExists = note.getRelations("tag").some(rel => rel.targetNoteId === tagId);
        await api.runAsyncOnBackendWithManualTransactionHandling(
            async (noteId, tagId, tagExists) => {
                const noteToUpdate = await api.getNote(noteId);
                if (tagExists) {
                    noteToUpdate.removeRelation("tag", tagId);
                } else {
                    noteToUpdate.addRelation("tag", tagId);
                }
                await noteToUpdate.save();
            },
            [noteId, tagId, tagExists]
        );
        
        setTimeout(() => this.refresh(), 100);
    }

    // FIXED: This now uses backend operations where getAncestors() is available
    async findTagContainer(startNote) {
        console.log("[Tagging Widget] Starting search from note:", startNote.title, startNote.noteId);
        
        // If TAG_CONTAINER_NOTE_ID is set, use it directly
        if (TAG_CONTAINER_NOTE_ID) {
            console.log("[Tagging Widget] Using direct tag container ID:", TAG_CONTAINER_NOTE_ID);
            const tagContainer = await api.getNote(TAG_CONTAINER_NOTE_ID);
            if (tagContainer) {
                console.log("[Tagging Widget] Found tag container:", tagContainer.title, tagContainer.noteId);
                return tagContainer;
            } else {
                console.log("[Tagging Widget] WARNING: Tag container with ID", TAG_CONTAINER_NOTE_ID, "not found!");
                return null;
            }
        }
        
        // Otherwise, run the search on the backend where all note methods are available
        const containerInfo = await api.runAsyncOnBackendWithManualTransactionHandling(
            async (noteId, rootNoteId) => {
                const startNote = await api.getNote(noteId);
                if (!startNote) return null;
                
                let searchScope;
                
                if (rootNoteId) {
                    // Get ancestors and build search scope with root limit
                    const ancestors = await startNote.getAncestors();
                    searchScope = [startNote, ...ancestors];
                    
                    const rootIndex = searchScope.findIndex(note => note.noteId === rootNoteId);
                    if (rootIndex !== -1) {
                        searchScope = searchScope.slice(0, rootIndex + 1);
                    } else {
                        // Root not found in hierarchy - this is a warning condition
                        return { error: "Root note not found in hierarchy" };
                    }
                } else {
                    // No root specified - use traditional search
                    searchScope = null;
                }
                
                // Search for tag container
                if (searchScope) {
                    // Use the limited scope
                    for (const note of searchScope) {
                        const children = await note.getChildNotes();
                        const container = children.find(child => child.hasLabel("availableTags"));
                        if (container) {
                            return { noteId: container.noteId, title: container.title };
                        }
                    }
                } else {
                    // Traditional search upward
                    let current = startNote;
                    while (current) {
                        const children = await current.getChildNotes();
                        const container = children.find(child => child.hasLabel("availableTags"));
                        if (container) {
                            return { noteId: container.noteId, title: container.title };
                        }
                        const parents = await current.getParentNotes();
                        current = parents[0];
                    }
                }
                
                return null;
            },
            [startNote.noteId, TAG_HIERARCHY_ROOT_NOTE_ID]
        );
        
        if (!containerInfo) {
            console.log("[Tagging Widget] WARNING: No tag container found!");
            return null;
        }
        
        if (containerInfo.error) {
            console.log("[Tagging Widget] ERROR:", containerInfo.error);
            return null;
        }
        
        console.log("[Tagging Widget] Found tag container:", containerInfo.title, containerInfo.noteId);
        
        // Get the actual note object on the frontend
        return await api.getNote(containerInfo.noteId);
    }

    async updateAvailableTags(currentNote) {
        this.$availableTags.html("");
        
        const tagContainer = await this.findTagContainer(currentNote);
        
        if (!tagContainer) {
            console.log("[Tagging Widget] No tag container found");
            this.$availableTags.append($('<div class="dropdown-item disabled">No #availableTags found.</div>'));
            return;
        }
        
        const availableTagNotes = await tagContainer.getChildNotes();
        console.log("[Tagging Widget] Found", availableTagNotes.length, "available tags");
        
        if (availableTagNotes.length === 0) {
            this.$availableTags.append($('<div class="dropdown-item disabled">Tag container is empty.</div>'));
            return;
        }
        
        for (const tag of availableTagNotes) {
            this.$availableTags.append(
                $("<a />")
                    .addClass("dropdown-item")
                    .on('click', async (e) => {
                        e.stopPropagation();
                        this.$widget.find('.dropdown-menu').removeClass('show');
                        await this.toggleTag(currentNote.noteId, tag.noteId);
                    })
                    .append(
                        $("<span />")
                            .addClass("badge badge-secondary")
                            .text(tag.title)
                            .css("background", tag.getLabelValue("badgeBackground"))
                            .css("color", tag.getLabelValue("badgeColor"))
                            .prepend($("<i />").addClass(tag.getLabelValue("iconClass")).css("margin-right", "3px"))
                    )
            );
        }
    }
    
    onNoteSwitched() {
        $(document).off('click.taggingWidget', this.handleDocumentClick);
    }
}

module.exports = new TaggingToolbarWidget();
