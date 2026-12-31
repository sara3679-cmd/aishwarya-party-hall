import { Decoration, decorationCategories } from './decorations';
import { d1CatalogStore } from '../db/d1-catalog-store';

export function decorationStore() {
 return d1CatalogStore<{categories:string[];designs:Decoration[]}>('decoration_catalog', {categories: decorationCategories, designs: []});
}
