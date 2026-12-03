-- В каждой связи проверяем И владельца, И идентификатор ресурса.
ALTER TABLE product.decks ADD CONSTRAINT decks_parent_owner_fk
  FOREIGN KEY (user_id,parent_id) REFERENCES product.decks(user_id,id) ON DELETE SET NULL (parent_id);
ALTER TABLE product.notes ADD CONSTRAINT notes_deck_owner_fk
  FOREIGN KEY (user_id,deck_id) REFERENCES product.decks(user_id,id) ON DELETE CASCADE;
ALTER TABLE product.cards ADD CONSTRAINT cards_note_owner_fk
  FOREIGN KEY (user_id,note_id) REFERENCES product.notes(user_id,id) ON DELETE CASCADE;
ALTER TABLE product.cards ADD CONSTRAINT cards_template_owner_fk
  FOREIGN KEY (user_id,template_ord) REFERENCES product.templates(user_id,ord);
ALTER TABLE product.review_log ADD CONSTRAINT reviews_card_owner_fk
  FOREIGN KEY (user_id,card_id) REFERENCES product.cards(user_id,id) ON DELETE CASCADE;
ALTER TABLE product.note_media ADD CONSTRAINT note_media_note_owner_fk
  FOREIGN KEY (user_id,note_id) REFERENCES product.notes(user_id,id) ON DELETE CASCADE;
ALTER TABLE product.note_media ADD CONSTRAINT note_media_asset_owner_fk
  FOREIGN KEY (user_id,asset_id) REFERENCES product.media_assets(user_id,id) ON DELETE CASCADE;
ALTER TABLE product.jobs ADD CONSTRAINT jobs_note_owner_fk
  FOREIGN KEY (user_id,note_id) REFERENCES product.notes(user_id,id) ON DELETE SET NULL (note_id);
ALTER TABLE product.jobs ADD CONSTRAINT jobs_deck_owner_fk
  FOREIGN KEY (user_id,deck_id) REFERENCES product.decks(user_id,id) ON DELETE SET NULL (deck_id);
