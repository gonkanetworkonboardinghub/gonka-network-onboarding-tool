/**
 * tokens-past.js — the tokens the Gonka network processed in each epoch, before
 * GNOT's own record of it begins.
 *
 * The network keeps an epoch's AI results only until the next epoch ends, so
 * the past cannot be read from it again. These figures were read once, on
 * 18 December 2026: tokens (questions read plus answers written) in each epoch
 * from 253, the first one counted epoch by epoch, to 491. From epoch 492 on the
 * line is carried by scripts/usage-snapshot.js, which works each finished
 * epoch out from what the network itself recorded.
 *
 *   from    the first epoch of `v`
 *   unit    what one step of `v` is worth, in tokens (ten million)
 *   v       one figure per epoch, in units
 *   before  what was counted before `from`, by day and not by epoch, in units:
 *           it belongs in an all-time total, and is too little to draw
 */
module.exports = {
  from: 253,
  unit: 1e7,
  before: 370,
  v: [19, 100, 116, 86, 22, 35, 133, 84, 222, 392, 324, 229, 219, 11, 499, 31, 67, 266, 66, 14, 199, 25, 110, 2, 510, 62, 145, 85, 253, 110,
    215, 238, 252, 183, 277, 125, 191, 208, 382, 128, 101, 132, 190, 240, 329, 219, 305, 258, 224, 251, 264, 292, 448, 392, 332, 172, 207, 146, 191, 392,
    579, 535, 516, 449, 465, 889, 257, 552, 803, 801, 800, 859, 895, 1502, 719, 784, 393, 1010, 1420, 1230, 871, 896, 1212, 1347, 911, 758, 639, 630, 616, 880,
    747, 717, 874, 889, 902, 826, 851, 685, 956, 1021, 907, 965, 1075, 848, 639, 833, 821, 1050, 1731, 1680, 1795, 2030, 1556, 1750, 2165, 2472, 2758, 1555, 1752, 1710,
    1927, 2027, 2126, 1498, 1988, 2151, 865, 1793, 2190, 1982, 1714, 1654, 1843, 1436, 1681, 1032, 1380, 2189, 2026, 2310, 2017, 2953, 2289, 2362, 2385, 5510, 7251, 6522, 3570, 4380,
    6864, 5535, 5251, 4075, 6248, 4447, 3740, 6247, 5000, 5953, 9568, 9990, 11726, 10179, 10340, 9232, 10944, 9571, 12355, 11484, 10916, 11277, 11237, 12927, 10063, 6633, 10038, 13078, 11231, 11471,
    8733, 10038, 12162, 11359, 12092, 10919, 12523, 11357, 11944, 12592, 10482, 11263, 10408, 11366, 8341, 9110, 10242, 11465, 11620, 13427, 13185, 7778, 6939, 10206, 8361, 11714, 8318, 6017, 8460, 8326,
    7461, 8732, 9388, 10115, 9620, 8914, 8455, 8761, 8551, 6568, 8450, 7043, 10348, 11558, 8975, 7819, 7790, 8597, 8598, 7125, 7850, 8556, 8371, 5951, 5774, 6660, 9240, 8532, 8128]
};
