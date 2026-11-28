Version 4
SymbolType CELL
RECTANGLE Normal -64 -80 64 80
TEXT 0 -68 Center 1 KEYPAD 4×4
LINE Normal -64 -48 -96 -48
TEXT -60 -48 Left 1 R1
LINE Normal -64 -16 -96 -16
TEXT -60 -16 Left 1 R2
LINE Normal -64 16 -96 16
TEXT -60 16 Left 1 R3
LINE Normal -64 48 -96 48
TEXT -60 48 Left 1 R4
LINE Normal 64 -48 96 -48
TEXT 60 -48 Right 1 C1
LINE Normal 64 -16 96 -16
TEXT 60 -16 Right 1 C2
LINE Normal 64 16 96 16
TEXT 60 16 Right 1 C3
LINE Normal 64 48 96 48
TEXT 60 48 Right 1 C4
RECTANGLE Normal -38 -38 -22 -22
TEXT -30 -30 Center 0 1
RECTANGLE Normal -18 -38 -2 -22
TEXT -10 -30 Center 0 2
RECTANGLE Normal 2 -38 18 -22
TEXT 10 -30 Center 0 3
RECTANGLE Normal 22 -38 38 -22
TEXT 30 -30 Center 0 A
RECTANGLE Normal -38 -18 -22 -2
TEXT -30 -10 Center 0 4
RECTANGLE Normal -18 -18 -2 -2
TEXT -10 -10 Center 0 5
RECTANGLE Normal 2 -18 18 -2
TEXT 10 -10 Center 0 6
RECTANGLE Normal 22 -18 38 -2
TEXT 30 -10 Center 0 B
RECTANGLE Normal -38 2 -22 18
TEXT -30 10 Center 0 7
RECTANGLE Normal -18 2 -2 18
TEXT -10 10 Center 0 8
RECTANGLE Normal 2 2 18 18
TEXT 10 10 Center 0 9
RECTANGLE Normal 22 2 38 18
TEXT 30 10 Center 0 C
RECTANGLE Normal -38 22 -22 38
TEXT -30 30 Center 0 *
RECTANGLE Normal -18 22 -2 38
TEXT -10 30 Center 0 0
RECTANGLE Normal 2 22 18 38
TEXT 10 30 Center 0 #
RECTANGLE Normal 22 22 38 38
TEXT 30 30 Center 0 D
WINDOW 0 0 -88 Bottom 2
WINDOW 3 0 0 Invisible 2
SYMATTR SpiceLine vcc=5 vil={0.3*vcc} vih={0.7*vcc} vol=0 voh={vcc} iol=4m ioh=4m tr=6n tf=6n tpd=9n T_FIRST=1000 T_GAP=20000 T_HOLD=20000 hdl=auto
SYMATTR Prefix X
SYMATTR Value keypad4x4
SYMATTR ModelFile keypad4x4.sub
SYMATTR Description 4×4 matrix keypad: scan rows R1–R4 (active low), read columns C1–C4; presses the keys of KEYS in order (set in the code)
PIN -96 -48 NONE 0
PINATTR PinName r1
PINATTR SpiceOrder 1
PIN -96 -16 NONE 0
PINATTR PinName r2
PINATTR SpiceOrder 2
PIN -96 16 NONE 0
PINATTR PinName r3
PINATTR SpiceOrder 3
PIN -96 48 NONE 0
PINATTR PinName r4
PINATTR SpiceOrder 4
PIN 96 -48 NONE 0
PINATTR PinName c1
PINATTR SpiceOrder 5
PIN 96 -16 NONE 0
PINATTR PinName c2
PINATTR SpiceOrder 6
PIN 96 16 NONE 0
PINATTR PinName c3
PINATTR SpiceOrder 7
PIN 96 48 NONE 0
PINATTR PinName c4
PINATTR SpiceOrder 8
