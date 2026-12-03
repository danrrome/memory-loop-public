import test from 'node:test';
import assert from 'node:assert/strict';
import {keyboardScrollOffset} from '../src/ui/keyboard-scroll';

const viewport={viewportTop:80,viewportHeight:320,keyboardTop:460,scrollY:100};
test('a typing phrase below the resized viewport clears the footer and keyboard',()=>{
 const input={inputTop:430,inputHeight:80};
 const offset=keyboardScrollOffset({...viewport,...input});
 const movedBottom=input.inputTop+input.inputHeight-(offset-viewport.scrollY);
 assert.equal(movedBottom,388); // viewport ends at400: leave12px above its footer.
 assert.ok(movedBottom<viewport.keyboardTop);
});
test('already visible letters stay still while typing',()=>{
 assert.equal(keyboardScrollOffset({...viewport,inputTop:220,inputHeight:80}),100);
});
test('an unresized window uses the real keyboard top',()=>{
 const offset=keyboardScrollOffset({...viewport,viewportHeight:720,inputTop:550,inputHeight:60});
 assert.equal(550+60-(offset-100),448);
});
test('a resized Android window does not subtract keyboard height twice',()=>{
 assert.equal(keyboardScrollOffset({...viewport,inputTop:260,inputHeight:60}),100);
});
test('an input above the viewport scrolls back into view without negative offsets',()=>{
 assert.equal(keyboardScrollOffset({...viewport,inputTop:70,inputHeight:40}),78);
 assert.equal(keyboardScrollOffset({...viewport,scrollY:5,inputTop:70,inputHeight:40}),0);
});
test('a very tall phrase keeps its first row reachable on a small screen',()=>{
 const offset=keyboardScrollOffset({...viewport,inputTop:420,inputHeight:600});
 assert.equal(420-(offset-100),92);
});
test('layout measurement works before keyboard metrics and ignores an empty viewport',()=>{
 assert.equal(keyboardScrollOffset({...viewport,keyboardTop:undefined,inputTop:430,inputHeight:80}),222);
 assert.equal(keyboardScrollOffset({...viewport,viewportHeight:0,inputTop:430,inputHeight:80}),100);
});
